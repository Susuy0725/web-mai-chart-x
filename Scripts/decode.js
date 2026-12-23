import { PathRecorder, noteRefPos, innerCirleBase, isObject } from './core/chartGeometry.js';
import { buildPlayScoreRes } from './core/noteScore.js';

export let errs = [];
export let errpos = [];
export let warns = [];
export let warnpos = [];

let errItems = [];
let warnItems = [];
let _diagnosticKeys = new Set();

let _sp = [];
let _disableSyntaxCheck = false;

const recordDiagnostic = (level, code, params = {}, fallbackMsg = '', posArg = null, extra = {}) => {
    if (_disableSyntaxCheck) return;

    let commaIdx;
    let snippet;
    if (isObject(posArg) && posArg.errpos !== undefined) {
        commaIdx = posArg.errpos;
        snippet = _sp[commaIdx];
    } else if (typeof posArg === 'number') {
        commaIdx = posArg;
        snippet = _sp[commaIdx];
    }

    const dedupKey = `${level}:${code}:${commaIdx ?? ''}:${JSON.stringify(params)}`;
    if (_diagnosticKeys.has(dedupKey)) return;
    _diagnosticKeys.add(dedupKey);

    const formattedMsg = fallbackMsg;

    const item = {
        level,
        code,
        params,
        ...(extra.reasonCode ? { reasonCode: extra.reasonCode, reasonParams: extra.reasonParams || {} } : {}),
        ...(commaIdx !== undefined ? { errpos: commaIdx } : {}),
        ...(snippet !== undefined ? { snippet } : {}),
        message: formattedMsg,
    };

    if (level === 'error') {
        errs.push(formattedMsg);
        errItems.push(item);
        if (commaIdx !== undefined) errpos.push(commaIdx);
    } else {
        warns.push(formattedMsg);
        warnItems.push(item);
        if (commaIdx !== undefined) warnpos.push(commaIdx);
    }
};

const pushError = (code, params, fallbackMsg, posArg = null, extra = {}) => {
    recordDiagnostic('error', code, params, fallbackMsg, posArg, extra);
};

const pushWarning = (code, params, fallbackMsg, posArg = null, extra = {}) => {
    recordDiagnostic('warning', code, params, fallbackMsg, posArg, extra);
};

// Pre-compiled regular expressions for optimal performance
const REGEX_MULTILINE_COMMENT = /\|\*[\s\S]*?(?:\*\||$)/g;
const REGEX_COMMENT = /\|\|.*$/gm;
const REGEX_WHITESPACE = /\s+/g;
const REGEX_POS_MATCH = /^\d+/;
const REGEX_TOUCH_MATCH = /^([ABCDE])(\d+)|C/;
const REGEX_SLIDE_SYMBOL = /((?:pp)|(?:qq)|[-<>^vpqszVw])/g;
const REGEX_SLIDE_PATTERN = /((?:pp)|(?:qq)|[-<>^vpqszVw\*])\d*/g;
const REGEX_BRACKET_CONTENT = /\[[^\]]*\]/g;
const REGEX_SINGLE_BRACKET = /\[([^\[\]]*)\]/;
const REGEX_VALID_FLAGS = /[bx\$fh@?!m]/g;
const REGEX_POS_TOUCH_PREFIX = /^([ABCDE]\d+|C|\d+)/;

/**
 * Strict property tag parsing function.
 * Supported property tags:
 *  - <HS*number|NULL> (e.g. <HS*1.25>, <HS*1>, <HS*0.5>, <HS*NULL>)
 *  - <SIZE*number|NULL> or <SIZE*(number,number)> (e.g. <SIZE*2>, <SIZE*(1.5,2)>, <SIZE*NULL>)
 *  - <COLOR*RRGGBB|RRGGBBAA|NULL> (e.g. <COLOR*FF0000>, <COLOR*00FF00AA>, <COLOR*NULL>)
 *  - <ALPHA*number|NULL> (e.g. <ALPHA*0.5>, <ALPHA*0>, <ALPHA*NULL>)
 *  - <ANGLE*number|NULL> (e.g. <ANGLE*30>, <ANGLE*-45>, <ANGLE*NULL>)
 *  - <FAKE*True|False|1|0|NULL> (e.g. <FAKE*True>, <FAKE*False>)
 *
 * @param {string} tagContent - The content inside <...> without angle brackets
 * @returns {{ valid: boolean, type?: 'HS'|'SIZE'|'COLOR'|'ALPHA'|'ANGLE'|'FAKE', value?: any, isReset?: boolean, raw: string, error?: string, errorCode?: string, errorParams?: Object }}
 */
function parsePropertyTag(tagContent) {
    const trimmed = tagContent.trim();
    if (!trimmed) {
        return { valid: false, raw: trimmed, error: 'Empty property tag', errorCode: 'decode.propError.empty', errorParams: {} };
    }

    // 1. HS Property: <HS*<number|NULL>>
    if (/^HS\*/i.test(trimmed)) {
        const valStr = trimmed.slice(3).trim();
        if (/^NULL$/i.test(valStr)) {
            return { valid: true, type: 'HS', value: 1, isReset: true, raw: trimmed };
        }
        if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(valStr)) {
            return { valid: false, raw: trimmed, error: `Invalid HS value: "${valStr}"`, errorCode: 'decode.propError.invalidHs', errorParams: { value: valStr } };
        }
        const num = parseFloat(valStr);
        if (isNaN(num) || !isFinite(num)) {
            return { valid: false, raw: trimmed, error: `Invalid HS value: "${valStr}"`, errorCode: 'decode.propError.invalidHs', errorParams: { value: valStr } };
        }
        return { valid: true, type: 'HS', value: num, raw: trimmed };
    }

    // 2. SIZE Property: <SIZE*<number|NULL>> or <SIZE*(<number>,<number>)>
    if (/^SIZE\*/i.test(trimmed)) {
        const valStr = trimmed.slice(5).trim();
        if (/^NULL$/i.test(valStr)) {
            return { valid: true, type: 'SIZE', value: null, isReset: true, raw: trimmed };
        }
        // Form A: Single scale number, e.g. SIZE*2, SIZE*1.5
        if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(valStr)) {
            const num = parseFloat(valStr);
            if (isNaN(num) || !isFinite(num)) {
                return { valid: false, raw: trimmed, error: `Invalid SIZE value: "${valStr}"`, errorCode: 'decode.propError.invalidSizeValue', errorParams: { value: valStr } };
            }
            return { valid: true, type: 'SIZE', value: num, raw: trimmed };
        }
        // Form B: 2D Tuple with explicit parentheses, e.g. SIZE*(1.5,2)
        const tupleMatch = valStr.match(/^\(\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*\)$/);
        if (tupleMatch) {
            const v1 = parseFloat(tupleMatch[1]);
            const v2 = parseFloat(tupleMatch[2]);
            if (isNaN(v1) || !isFinite(v1) || isNaN(v2) || !isFinite(v2)) {
                return { valid: false, raw: trimmed, error: `Invalid SIZE tuple values: "${valStr}"`, errorCode: 'decode.propError.invalidSizeTuple', errorParams: { value: valStr } };
            }
            return { valid: true, type: 'SIZE', value: [v1, v2], raw: trimmed };
        }
        // Any other form (e.g. SIZE*NaN, SIZE*6,9 without parens) is invalid!
        return { valid: false, raw: trimmed, error: `Invalid SIZE format: "${valStr}"`, errorCode: 'decode.propError.invalidSizeFormat', errorParams: { value: valStr } };
    }

    // 3. COLOR Property: <COLOR*RRGGBB> (6-digit hex), <COLOR*RRGGBBAA> (8-digit hex), or <COLOR*NULL>
    if (/^COLOR\*/i.test(trimmed)) {
        const valStr = trimmed.slice(6).trim();
        if (/^NULL$/i.test(valStr)) {
            return { valid: true, type: 'COLOR', value: null, isReset: true, raw: trimmed };
        }
        if (!/^(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/.test(valStr)) {
            return { valid: false, raw: trimmed, error: `Invalid COLOR format (must be 6 or 8 hex digits): "${valStr}"`, errorCode: 'decode.propError.invalidColorFormat', errorParams: { value: valStr } };
        }
        return { valid: true, type: 'COLOR', value: '#' + valStr, raw: trimmed };
    }

    // 4. ALPHA Property: <ALPHA*<number|NULL>>
    if (/^ALPHA\*/i.test(trimmed)) {
        const valStr = trimmed.slice(6).trim();
        if (/^NULL$/i.test(valStr)) {
            return { valid: true, type: 'ALPHA', value: null, isReset: true, raw: trimmed };
        }
        if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(valStr)) {
            return { valid: false, raw: trimmed, error: `Invalid ALPHA value: "${valStr}"`, errorCode: 'decode.propError.invalidAlpha', errorParams: { value: valStr } };
        }
        const num = parseFloat(valStr);
        if (isNaN(num) || !isFinite(num)) {
            return { valid: false, raw: trimmed, error: `Invalid ALPHA value: "${valStr}"`, errorCode: 'decode.propError.invalidAlpha', errorParams: { value: valStr } };
        }
        return { valid: true, type: 'ALPHA', value: num, raw: trimmed };
    }

    // 5. ANGLE Property: <ANGLE*<number|NULL>>
    if (/^ANGLE\*/i.test(trimmed)) {
        const valStr = trimmed.slice(6).trim();
        if (/^NULL$/i.test(valStr)) {
            return { valid: true, type: 'ANGLE', value: null, isReset: true, raw: trimmed };
        }
        if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(valStr)) {
            return { valid: false, raw: trimmed, error: `Invalid ANGLE value: "${valStr}"`, errorCode: 'decode.propError.invalidAngle', errorParams: { value: valStr } };
        }
        const num = parseFloat(valStr);
        if (isNaN(num) || !isFinite(num)) {
            return { valid: false, raw: trimmed, error: `Invalid ANGLE value: "${valStr}"`, errorCode: 'decode.propError.invalidAngle', errorParams: { value: valStr } };
        }
        return { valid: true, type: 'ANGLE', value: num, raw: trimmed };
    }

    // 6. FAKE Property: <FAKE*<True|False|1|0|NULL>>
    if (/^FAKE\*/i.test(trimmed)) {
        const valStr = trimmed.slice(5).trim();
        if (/^(?:TRUE|1)$/i.test(valStr)) {
            return { valid: true, type: 'FAKE', value: true, raw: trimmed };
        }
        if (/^(?:FALSE|0|NULL)$/i.test(valStr)) {
            return { valid: true, type: 'FAKE', value: false, isReset: /^NULL$/i.test(valStr), raw: trimmed };
        }
        return { valid: false, raw: trimmed, error: `Invalid FAKE value: "${valStr}"`, errorCode: 'decode.propError.invalidFake', errorParams: { value: valStr } };
    }

    return { valid: false, raw: trimmed, error: `Unknown property tag: "${trimmed}"`, errorCode: 'decode.propError.unknown', errorParams: { tag: trimmed } };
}

const REGEX_STRICT_NUMBER = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

/**
 * 嚴格解析非負數（僅允許純整數或浮點數，拒絕如 "234dcbk;" 等尾隨雜訊）
 * @param {string} str
 * @returns {number} 合法時回傳有限非負數值，否則回傳 NaN
 */
function parseStrictNonNegNumber(str) {
    if (typeof str !== 'string') return NaN;
    const trimmed = str.trim();
    if (!REGEX_STRICT_NUMBER.test(trimmed)) return NaN;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : NaN;
}

/**
 * 解析滑星移動時間部分
 * @param {string} str 可為 "bpm#t:b"、"bpm#s"、"#s"、"t:b"，僅在 allowBareSeconds 為 true（即 "##" 右側）時才允許純秒數 "s"
 * @param {number} fallbackBpm
 * @param {boolean} [allowBareSeconds=false]
 * @returns {{ time: number, bpm?: number, error?: string, errorCode?: string, errorParams?: Object }}
 */
function parseSlideMovement(str, fallbackBpm, allowBareSeconds = false) {
    if (!str) return { time: -1, error: 'Empty movement duration', errorCode: 'decode.timeError.emptyMovement', errorParams: {} };
    const s = str.trim();

    // 0. 直接指定秒數 "#seconds"（例如 [#1.234] 或 3###1.5）
    if (s.startsWith('#')) {
        const secStr = s.slice(1).trim();
        const sec = parseStrictNonNegNumber(secStr);
        if (isNaN(sec) || sec < 0) {
            return { time: -1, error: `Invalid slide seconds value: "${s}"`, errorCode: 'decode.timeError.invalidSlideSeconds', errorParams: { value: s } };
        }
        return { time: sec };
    }

    // 1. 含有指定 BPM "#" (例如 160#8:3 或 160#2)
    if (s.includes('#')) {
        const parts = s.split('#');
        if (parts.length !== 2) {
            return { time: -1, error: `Invalid slide format with multiple "#": "${s}"`, errorCode: 'decode.timeError.multipleHash', errorParams: { value: s } };
        }
        const bpmStr = parts[0].trim();
        const tbStr = parts[1].trim();

        const overrideBpm = parseStrictNonNegNumber(bpmStr);
        if (isNaN(overrideBpm) || overrideBpm <= 0) {
            return { time: -1, error: `Invalid slide BPM value: "${bpmStr}"`, errorCode: 'decode.timeError.invalidSlideBpm', errorParams: { value: bpmStr } };
        }
        if (!tbStr) {
            return { time: -1, error: `Missing slide duration after "#"`, errorCode: 'decode.timeError.missingDurationAfterHash', errorParams: {} };
        }

        // 移動時間為拍數 "t:b"
        if (tbStr.includes(':')) {
            const beatRes = parseBeatRatio(tbStr, overrideBpm);
            if (beatRes.time < 0) return beatRes;
            return { time: beatRes.time, bpm: overrideBpm };
        }

        // 移動時間為秒數 "s" (bpm#s)
        const sec = parseStrictNonNegNumber(tbStr);
        if (isNaN(sec) || sec < 0) {
            return { time: -1, error: `Invalid slide seconds value: "${tbStr}"`, errorCode: 'decode.timeError.invalidSlideSeconds', errorParams: { value: tbStr } };
        }
        return { time: sec, bpm: overrideBpm };
    }

    // 2. 拍數 "t:b" (使用 fallbackBpm)
    if (s.includes(':')) {
        return parseBeatRatio(s, fallbackBpm);
    }

    // 3. 純秒數 "s" 僅在 "##" 右側合法（例如 [3##1.5]）；無 "##" 時直接寫 [98] 不合法（須為 [#98]）
    if (allowBareSeconds) {
        const sec = parseStrictNonNegNumber(s);
        if (!isNaN(sec) && sec >= 0) {
            return { time: sec };
        }
    }

    return { time: -1, error: `Invalid slide duration format: "${s}"`, errorCode: 'decode.timeError.invalidSlideDuration', errorParams: { value: s } };
}

/**
 * 解析拍數比例 "t:b" 並計算時長 (240 / bpm) * (b / t)
 * @param {string} str "4:1"
 * @param {number} bpm
 * @returns {{ time: number, error?: string, errorCode?: string, errorParams?: Object }}
 */
function parseBeatRatio(str, bpm) {
    const parts = str.split(':');
    if (parts.length !== 2) {
        return { time: -1, error: `Invalid beat ratio format: "${str}"`, errorCode: 'decode.timeError.invalidBeatRatioFormat', errorParams: { value: str } };
    }
    const t = parseStrictNonNegNumber(parts[0]);
    const b = parseStrictNonNegNumber(parts[1]);
    if (isNaN(t) || isNaN(b) || t <= 0 || b < 0) {
        return { time: -1, error: `Invalid beat ratio values: "${str}"`, errorCode: 'decode.timeError.invalidBeatRatioValues', errorParams: { value: str } };
    }
    const time = (240 / bpm) * (b / t);
    return { time };
}

/**
 * 解析滑星時長字串 (支援 Simai 官方書式: [a:b], [bpm#a:b], [bpm#s], [#s], [delay##...])
 * @param {string} str 括號內字串，如 "1.5##160#4:1", "4:1", "#1.5", "160#8:3", "3##1.5" 等
 * @param {number} currentBpm 當前曲目/小節基準 BPM
 * @returns {{ time: number, delay: number, error?: string, errorCode?: string, errorParams?: Object }}
 */
export function parseSlideTime(str, currentBpm) {
    if (!str || typeof str !== 'string') {
        return { time: -1, delay: -1, error: 'Empty slide duration format', errorCode: 'decode.timeError.emptySlideDuration', errorParams: {} };
    }
    const clean = str.trim();
    if (!clean) {
        return { time: -1, delay: -1, error: 'Empty slide duration format', errorCode: 'decode.timeError.emptySlideDuration', errorParams: {} };
    }

    // 1. 自訂等待時間 (含有 "##")
    if (clean.includes('##')) {
        const parts = clean.split('##');
        if (parts.length !== 2) {
            return { time: -1, delay: -1, error: `Invalid slide timing format with multiple "##": "${clean}"`, errorCode: 'decode.timeError.multipleDoubleHash', errorParams: { value: clean } };
        }
        const delayStr = parts[0].trim();
        const moveStr = parts[1].trim();

        const delay = parseStrictNonNegNumber(delayStr);
        if (isNaN(delay) || delay < 0) {
            return { time: -1, delay: -1, error: `Invalid slide delay value: "${delayStr}"`, errorCode: 'decode.timeError.invalidSlideDelay', errorParams: { value: delayStr } };
        }
        if (!moveStr) {
            return { time: -1, delay: -1, error: 'Missing move duration after "##"', errorCode: 'decode.timeError.missingMoveAfterDoubleHash', errorParams: {} };
        }

        const moveRes = parseSlideMovement(moveStr, currentBpm, true);
        if (moveRes.time < 0) {
            return { time: -1, delay: -1, error: moveRes.error, errorCode: moveRes.errorCode, errorParams: moveRes.errorParams };
        }
        return { time: moveRes.time, delay, error: null };
    }

    // 2. 未指定等待時間 (無 "##")，不允許裸寫純數字（如 [98] 須寫為 [#98]）
    const moveRes = parseSlideMovement(clean, currentBpm, false);
    if (moveRes.time < 0) {
        return { time: -1, delay: -1, error: moveRes.error, errorCode: moveRes.errorCode, errorParams: moveRes.errorParams };
    }
    const defaultDelay = 60 / (moveRes.bpm || currentBpm);
    return { time: moveRes.time, delay: defaultDelay, error: null };
}

/**
 * 解析 Hold 音符時長字串（僅支援 "t:b"、"bpm#t:b"、"bpm#s"、"#s"，不允許無 # 的純數字如 [98]）
 * @param {string} str 如 "4:1", "160#4:1", "#1.234"
 * @param {number} currentBpm
 * @returns {{ time: number, delay: number, error?: string, errorCode?: string, errorParams?: Object }}
 */
export function parseHoldTime(str, currentBpm) {
    if (!str || typeof str !== 'string') {
        return { time: -1, delay: 0, error: 'Empty hold duration format', errorCode: 'decode.timeError.emptyHoldDuration', errorParams: {} };
    }
    const clean = str.trim();
    if (!clean) {
        return { time: -1, delay: 0, error: 'Empty hold duration format', errorCode: 'decode.timeError.emptyHoldDuration', errorParams: {} };
    }

    // 1. 直給秒數格式: "#seconds"
    if (clean.startsWith('#')) {
        const secStr = clean.slice(1).trim();
        const sec = parseStrictNonNegNumber(secStr);
        if (isNaN(sec) || sec < 0) {
            return { time: -1, delay: 0, error: `Invalid hold duration value: "${clean}"`, errorCode: 'decode.timeError.invalidHoldValue', errorParams: { value: clean } };
        }
        return { time: sec, delay: 0, error: null };
    }

    // 2. 指定 BPM 之拍數或秒數: "bpm#t:b" 或 "bpm#s"
    if (clean.includes('#')) {
        const parts = clean.split('#');
        if (parts.length !== 2) {
            return { time: -1, delay: 0, error: `Invalid hold format with multiple "#": "${clean}"`, errorCode: 'decode.timeError.multipleHash', errorParams: { value: clean } };
        }
        const overrideBpm = parseStrictNonNegNumber(parts[0]);
        if (isNaN(overrideBpm) || overrideBpm <= 0) {
            return { time: -1, delay: 0, error: `Invalid hold BPM value: "${parts[0]}"`, errorCode: 'decode.timeError.invalidHoldBpm', errorParams: { value: parts[0] } };
        }
        const tbStr = parts[1].trim();
        if (tbStr.includes(':')) {
            const beatRes = parseBeatRatio(tbStr, overrideBpm);
            if (beatRes.time < 0) return { time: -1, delay: 0, error: beatRes.error, errorCode: beatRes.errorCode, errorParams: beatRes.errorParams };
            return { time: beatRes.time, delay: 0, error: null };
        }
        const sec = parseStrictNonNegNumber(tbStr);
        if (isNaN(sec) || sec < 0) {
            return { time: -1, delay: 0, error: `Invalid hold seconds value: "${tbStr}"`, errorCode: 'decode.timeError.invalidHoldSeconds', errorParams: { value: tbStr } };
        }
        return { time: sec, delay: 0, error: null };
    }

    // 3. 標準拍數: "t:b"
    if (clean.includes(':')) {
        const beatRes = parseBeatRatio(clean, currentBpm);
        if (beatRes.time < 0) return { time: -1, delay: 0, error: beatRes.error, errorCode: beatRes.errorCode, errorParams: beatRes.errorParams };
        return { time: beatRes.time, delay: 0, error: null };
    }

    return { time: -1, delay: 0, error: `Invalid hold duration format: "${clean}"`, errorCode: 'decode.timeError.invalidHoldDuration', errorParams: { value: clean } };
}

/**
 * 向下相容的 parseBeats 介面
 */
export function parseBeats(str, bpm, slide = false) {
    if (slide) {
        return parseSlideTime(str, bpm);
    }
    return parseHoldTime(str, bpm);
}
// Pre-computed mathematical constants
const PI = Math.PI;
const HALF_PI = Math.PI * 0.5;
const QUARTER_PI = Math.PI / 4;

const R_INNER_38 = innerCirleBase * 0.38;
const R_OUTER_42 = innerCirleBase * 0.42;
const R_INNER_S_Z = innerCirleBase * 0.414;
const R_CIR_CENTER = innerCirleBase * 0.456;
const R_CIR_ARC_1 = innerCirleBase * 0.472;
const R_CIR_ARC_2 = innerCirleBase * 0.466;

// Pre-computed lookup factors for pp and qq slides
const PP_C_FACTORS = [-0.3, -0.35, -0.2, 0, 0.02, 0, -0.15, -0.2];
const QQ_C_FACTORS = [0.3, 0.35, 0.2, 0, -0.02, 0, 0.15, 0.2];

const _slidePathCache = new Map();

/**
 * Calculates geometry path for a slide note (with memoization cache).
 * @param {number} start Start position (1-8)
 * @param {number} end End position (1-8)
 * @param {string} type Slide type identifier
 * @param {number|null} mid Middle position for V slides
 * @returns {{ path: PathRecorder, additional: Object, illegal: boolean }}
 */
export function getSlidePath(start, end, type, mid = null) {
    const key = `${start}_${end}_${type}_${mid ?? ''}`;
    const cached = _slidePathCache.get(key);
    if (cached) {
        return cached;
    }
    const computed = computeSlidePath(start, end, type, mid);
    _slidePathCache.set(key, computed);
    return computed;
}

function computeSlidePath(start, end, type, mid = null) {
    const r = new PathRecorder();
    const startInfo = noteRefPos[start - 1];
    const endInfo = noteRefPos[end - 1];
    let illegal = false;
    const c = (end - start + 8) % 8;
    const e = start === end;
    const additional = {};

    switch (type) {
        case '-':
            if (c === 1 || c === 7 || e) illegal = true;
            r.moveTo(startInfo.x, startInfo.y);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        case '^':
            if (c === 4 || e) illegal = true;
            if (e) {
                r.moveTo(startInfo.x, startInfo.y);
                break;
            }
            r.arc(0, 0, innerCirleBase, startInfo.rot - HALF_PI, endInfo.rot - HALF_PI, c > 4);
            break;
        case '>':
            r.arc(0, 0, innerCirleBase, startInfo.rot - HALF_PI, endInfo.rot - HALF_PI, start >= 3 && start <= 6);
            break;
        case '<':
            r.arc(0, 0, innerCirleBase, startInfo.rot - HALF_PI, endInfo.rot - HALF_PI, !(start >= 3 && start <= 6));
            break;
        case 'v':
            if (c === 4 || e) illegal = true;
            r.moveTo(startInfo.x, startInfo.y);
            r.lineTo(0, 0);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        case 'V': {
            const s = (start - mid + 8) % 8;
            const m = (mid - end + 8) % 8;
            if (
                (s !== 2 && s !== 6) || e ||
                mid === end || start === mid ||
                (s === 2 && !(m >= 2 && m <= 5)) ||
                (s === 6 && !(m >= 3 && m <= 6))
            ) {
                illegal = true;
            }
            const midInfo = noteRefPos[mid - 1];
            r.moveTo(startInfo.x, startInfo.y);
            r.lineTo(midInfo.x, midInfo.y);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        }
        case 'q': {
            const startAngle = startInfo.rot - PI * 0.12;
            const endAngle = endInfo.rot + PI * 1.09;
            const exitAngle = endInfo.rot + PI * 1.265;

            r.moveTo(startInfo.x, startInfo.y);
            r.lineToArc(0, 0, R_INNER_38, startAngle);
            r.arc(0, 0, R_INNER_38 * 1.001, startAngle, endAngle, start < end && c >= 4);
            r.lineToArc(0, 0, R_OUTER_42, exitAngle);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        }
        case 'p': {
            const startAngle = startInfo.rot + PI * 1.09;
            const endAngle = endInfo.rot - PI * 0.12;
            const exitAngle = endInfo.rot - PI * 0.26;

            r.moveTo(startInfo.x, startInfo.y);
            r.lineToArc(0, 0, R_INNER_38, startAngle);
            r.arc(0, 0, R_INNER_38 * 1.001, startAngle, endAngle, !(end < start && (end - start + 8) % 8 <= 4));
            r.lineToArc(0, 0, R_OUTER_42, exitAngle);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        }
        case 'pp': {
            const cir = {
                x: Math.cos((start - 0.971) * QUARTER_PI) * R_CIR_CENTER,
                y: Math.sin((start - 0.971) * QUARTER_PI) * R_CIR_CENTER,
            };
            const angleFactor = PP_C_FACTORS[c] || 0;
            const anticlockwise = (end > start && (end - start + 8) % 8 >= 3) || (start > end && (end - start + 8) % 8 === 3);

            r.moveTo(startInfo.x, startInfo.y);
            r.lineToArc(cir.x, cir.y, R_CIR_ARC_1, startInfo.rot - PI);
            r.arc(cir.x, cir.y, R_CIR_ARC_2, startInfo.rot - PI, endInfo.rot + PI * angleFactor, true, anticlockwise);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        }
        case 'qq': {
            const qc = (start - end + 8) % 8;
            const cir = {
                x: Math.cos((start - 4.028) * QUARTER_PI) * R_CIR_CENTER,
                y: Math.sin((start - 4.028) * QUARTER_PI) * R_CIR_CENTER,
            };
            const angleFactor = QQ_C_FACTORS[qc] || 0;
            const anticlockwise = (start > end && qc >= 3) || (end > start && qc === 3);

            r.moveTo(startInfo.x, startInfo.y);
            r.lineToArc(cir.x, cir.y, R_CIR_ARC_1, startInfo.rot);
            r.arc(cir.x, cir.y, R_CIR_ARC_2, startInfo.rot, endInfo.rot + PI * (-1 + angleFactor), false, anticlockwise);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        }
        case 's':
            if (c !== 4 || e) illegal = true;
            r.moveTo(startInfo.x, startInfo.y);
            r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI);
            r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI * 2);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        case 'z':
            if (c !== 4 || e) illegal = true;
            r.moveTo(startInfo.x, startInfo.y);
            r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI * 2);
            r.lineToArc(0, 0, R_INNER_S_Z, startInfo.rot - PI);
            r.lineTo(endInfo.x, endInfo.y);
            break;
        case 'w': {
            if (c !== 4 || e) illegal = true;
            r.moveTo(startInfo.x, startInfo.y);
            r.lineTo(endInfo.x, endInfo.y);

            const a = noteRefPos[(end - 2 + 8) % 8];
            const b = noteRefPos[end % 8];
            additional.w1 = new PathRecorder();
            additional.w2 = new PathRecorder();

            additional.w1.moveTo(startInfo.x, startInfo.y);
            additional.w1.lineTo(a.x, a.y);

            additional.w2.moveTo(startInfo.x, startInfo.y);
            additional.w2.lineTo(b.x, b.y);
            break;
        }
        default:
            if (e) illegal = true;
            r.moveTo(startInfo.x, startInfo.y);
            r.lineTo(endInfo.x, endInfo.y);
            pushWarning('decode.warning.notImplementedSlideType', { type }, `Not implemented slide type: "${type}", defaulting to straight line`);
            illegal = true;
            break;
    }

    return { path: r, additional, illegal };
}

function splitChartByComma(str) {
    const parts = [];
    const unclosed = [];
    let current = '';
    let inBracket = 0; // [...]
    let inParen = 0;   // (...)
    let inBrace = 0;   // {...}
    let bracketOpenComma = -1;
    let parenOpenComma = -1;
    let braceOpenComma = -1;

    for (let i = 0; i < str.length; i++) {
        // If we encounter a property tag e.g. <SIZE*(1.5,2)> or <HS*1.25>, consume it atomically
        if (str[i] === '<') {
            const rest = str.slice(i);
            const propMatch = rest.match(/^<[A-Za-z]+\*[^>]*>/);
            if (propMatch) {
                current += propMatch[0];
                i += propMatch[0].length - 1;
                continue;
            }
        }

        const char = str[i];
        if (char === '[') {
            if (inBracket === 0) bracketOpenComma = parts.length;
            inBracket++;
        } else if (char === ']') {
            inBracket = Math.max(0, inBracket - 1);
            if (inBracket === 0) bracketOpenComma = -1;
        } else if (char === '(') {
            if (inParen === 0) parenOpenComma = parts.length;
            inParen++;
        } else if (char === ')') {
            inParen = Math.max(0, inParen - 1);
            if (inParen === 0) parenOpenComma = -1;
        } else if (char === '{') {
            if (inBrace === 0) braceOpenComma = parts.length;
            inBrace++;
        } else if (char === '}') {
            inBrace = Math.max(0, inBrace - 1);
            if (inBrace === 0) braceOpenComma = -1;
        }

        if (char === ',' && inBracket === 0 && inParen === 0 && inBrace === 0) {
            parts.push(current);
            current = '';
        } else {
            current += char;
        }
    }
    if (current !== '' || str.endsWith(',')) {
        parts.push(current);
    }

    if (inParen > 0 && parenOpenComma !== -1) unclosed.push({ type: 'paren', commaIndex: parenOpenComma });
    if (inBrace > 0 && braceOpenComma !== -1) unclosed.push({ type: 'brace', commaIndex: braceOpenComma });
    if (inBracket > 0 && bracketOpenComma !== -1) unclosed.push({ type: 'bracket', commaIndex: bracketOpenComma });

    return { parts, unclosed };
}

let _incrementalCache = {
    raw: null,
    baseOffset: true,
    splitParts: null,
    blocks: null,
    result: null
};

/**
 * 清除增量解析快取
 */
export function clearIncrementalCache() {
    _incrementalCache = {
        raw: null,
        baseOffset: true,
        splitParts: null,
        blocks: null,
        result: null
    };
}

/**
 * 解析單個逗號小節區塊 (Comma Block)
 * @param {string} e 該小節原始字串
 * @param {number} noteCommaIndex 逗號索引
 * @param {Object} state 進場時間與設定狀態
 * @param {Object} context 共享上下文 (baseOffset, tags, pushWarn)
 */
function decodeCommaBlock(e, noteCommaIndex, state, context) {
    let { nowTime, nowBpm, nowSplit, overrideSplitTime, hispeed, firstBpm, lastBpmTag, lastSplitTag, lastSplitTagCommIndex } = state;
    const { baseOffset, tags } = context;
    const commaNotes = [];
    const eventProps = [];
    let eventHispeed = null;
    let eventSize = null;
    let eventColor = null;
    let eventAlpha = null;
    let eventAngle = null;
    let eventFake = false;
    let tapCounts = 0, holdCounts = 0, slideCounts = 0, touchCounts = 0, breakCounts = 0;
    let maxEndTime = nowTime;
    let hasTimingChange = false;

    // 1. Extract leading tags (BPM, Split, and Property tags) in sequence
    while (e.length > 0) {
        if (e.startsWith('(')) {
            hasTimingChange = true;
            const closeIdx = e.indexOf(')');
            if (closeIdx === -1) {
                pushError('decode.error.unclosedBpmTag', {}, "Unclosed BPM tag '('", { errpos: noteCommaIndex });
                break;
            }
            const bpmContent = e.slice(1, closeIdx).trim();
            const bpmVal = parseStrictNonNegNumber(bpmContent);
            if (isNaN(bpmVal) || bpmVal <= 0) {
                pushError('decode.error.invalidBpm', { value: bpmContent }, `Invalid BPM value in (${bpmContent})`, { errpos: noteCommaIndex });
            } else {
                nowBpm = bpmVal;
                if (nowTime === 0 && baseOffset) nowTime = (60 / nowBpm) * 4;
                if (firstBpm === null) firstBpm = nowBpm;
                tags.push({ type: 'bpm', value: nowBpm, time: nowTime });

                let tg;
                if (lastBpmTag !== -1) {
                    tg = tags[lastBpmTag];
                    tg.nextTime = nowTime;
                }
                lastBpmTag = tags.length - 1;

                if (lastSplitTag !== -1 && tags[lastSplitTag].time !== nowTime && tg && tg.bpm !== nowBpm) {
                    tags.push({ type: 'split', value: nowSplit, bpm: nowBpm, time: nowTime, nohead: true, synthetic: true });
                    tags[lastSplitTag].renderTimes = noteCommaIndex - lastSplitTagCommIndex + 1;
                    lastSplitTag = tags.length - 1;
                    lastSplitTagCommIndex = noteCommaIndex;
                }
            }
            e = e.slice(closeIdx + 1);
        } else if (e.startsWith('{')) {
            hasTimingChange = true;
            const closeIdx = e.indexOf('}');
            if (closeIdx === -1) {
                pushError('decode.error.unclosedSplitTag', {}, "Unclosed split tag '{'", { errpos: noteCommaIndex });
                break;
            }
            const splitContent = e.slice(1, closeIdx).trim();
            if (splitContent.startsWith('#')) {
                const dur = parseStrictNonNegNumber(splitContent.slice(1));
                if (isNaN(dur) || dur < 0) {
                    pushError('decode.error.invalidSplitDuration', { value: splitContent }, `Invalid split duration in {${splitContent}}`, { errpos: noteCommaIndex });
                } else {
                    overrideSplitTime = dur;
                    tags.push({
                        type: 'split', value: nowSplit, bpm: nowBpm, time: nowTime,
                        nohead: lastBpmTag !== -1 && tags[lastBpmTag].time === nowTime,
                    });
                    lastSplitTag = tags.length - 1;
                    lastSplitTagCommIndex = noteCommaIndex;
                }
            } else {
                const splitVal = parseStrictNonNegNumber(splitContent);
                if (isNaN(splitVal) || splitVal <= 0) {
                    pushError('decode.error.invalidSplitValue', { value: splitContent }, `Invalid split value in {${splitContent}}`, { errpos: noteCommaIndex });
                } else {
                    nowSplit = splitVal;
                    overrideSplitTime = null;
                    tags.push({
                        type: 'split', value: nowSplit, bpm: nowBpm, time: nowTime,
                        nohead: lastBpmTag !== -1 && tags[lastBpmTag].time === nowTime,
                    });
                    lastSplitTag = tags.length - 1;
                    lastSplitTagCommIndex = noteCommaIndex;
                }
            }
            e = e.slice(closeIdx + 1);
        } else if (e.startsWith('<')) {
            const match = e.match(/^<([^>]*)>/);
            if (!match) {
                pushError('decode.error.unclosedPropertyTag', { tag: e }, `Unclosed property tag "${e}"`, { errpos: noteCommaIndex });
                break;
            }
            const tagContent = match[1];
            const parsed = parsePropertyTag(tagContent);
            if (!parsed.valid) {
                pushError(
                    'decode.error.invalidPropertyTag',
                    { tag: tagContent, reason: parsed.error || 'invalid syntax' },
                    `Invalid property tag <${tagContent}>: ${parsed.error || 'invalid syntax'}`,
                    { errpos: noteCommaIndex },
                    { reasonCode: parsed.errorCode, reasonParams: parsed.errorParams }
                );
            } else {
                eventProps.push(parsed.raw);
                if (parsed.type === 'HS') {
                    hispeed = parsed.value;
                    eventHispeed = parsed.value;
                } else if (parsed.type === 'SIZE') {
                    eventSize = parsed.value;
                } else if (parsed.type === 'COLOR') {
                    eventColor = parsed.value;
                } else if (parsed.type === 'ALPHA') {
                    eventAlpha = parsed.value;
                } else if (parsed.type === 'ANGLE') {
                    eventAngle = parsed.value;
                } else if (parsed.type === 'FAKE') {
                    eventFake = parsed.value;
                }
            }
            e = e.slice(match[0].length);
        } else {
            break;
        }
    }

    if (lastSplitTag !== -1) {
        tags[lastSplitTag].renderTimes = noteCommaIndex - lastSplitTagCommIndex + 1;
    }

    if (overrideSplitTime) nowBpm = 240 / overrideSplitTime;

    // 2. Detect misplaced property, split, or BPM tags inside e (after notes)
    const misplacedTags = e.match(/<[A-Za-z]+\*[^>]*>/g);
    if (misplacedTags) {
        for (const tag of misplacedTags) {
            pushError(
                'decode.error.misplacedPropertyTag',
                { tag },
                `Misplaced property tag "${tag}": property tags must only appear at the beginning of the note group`,
                { errpos: noteCommaIndex }
            );
        }
        e = e.replace(/<[A-Za-z]+\*[^>]*>/g, '');
    }

    let hasStructuralTimingError = false;
    const misplacedSplitTags = e.match(/\{[^{}]*\}/g);
    if (misplacedSplitTags) {
        hasStructuralTimingError = true;
        for (const tag of misplacedSplitTags) {
            pushError(
                'decode.error.misplacedSplitTag',
                { tag },
                `Misplaced split tag "${tag}": split tags must only appear at the beginning of the comma block`,
                { errpos: noteCommaIndex }
            );
        }
    }

    const misplacedBpmTags = e.match(/\([^()]*\)/g);
    if (misplacedBpmTags) {
        hasStructuralTimingError = true;
        for (const tag of misplacedBpmTags) {
            pushError(
                'decode.error.misplacedBpmTag',
                { tag },
                `Misplaced BPM tag "${tag}": BPM tags must only appear at the beginning of the comma block`,
                { errpos: noteCommaIndex }
            );
        }
    }

    const strayDelimiterCheck = e.replace(/\{[^{}]*\}/g, '').replace(/\([^()]*\)/g, '');
    if (strayDelimiterCheck.includes('(')) {
        hasStructuralTimingError = true;
        pushError('decode.error.unclosedBpmTag', {}, "Unclosed BPM tag '('", { errpos: noteCommaIndex });
    }
    if (strayDelimiterCheck.includes(')')) {
        hasStructuralTimingError = true;
        pushError('decode.error.unmatchedParen', {}, "Unexpected closing ')'", { errpos: noteCommaIndex });
    }
    if (strayDelimiterCheck.includes('{')) {
        hasStructuralTimingError = true;
        pushError('decode.error.unclosedSplitTag', {}, "Unclosed split tag '{'", { errpos: noteCommaIndex });
    }
    if (strayDelimiterCheck.includes('}')) {
        hasStructuralTimingError = true;
        pushError('decode.error.unmatchedBrace', {}, "Unexpected closing '}'", { errpos: noteCommaIndex });
    }

    const commaDuration = overrideSplitTime ?? (60 / nowBpm) * (4 / nowSplit);
    if (nowTime + commaDuration > maxEndTime) {
        maxEndTime = nowTime + commaDuration;
    }

    if (!e || e === '' || hasStructuralTimingError) {
        return {
            rawPart: e,
            commaIndex: noteCommaIndex,
            startTime: nowTime,
            duration: commaDuration,
            notes: commaNotes,
            counts: { tap: 0, hold: 0, slide: 0, touch: 0, break: 0 },
            maxEndTime,
            hasTimingChange,
            stateOut: {
                nowTime: nowTime + commaDuration,
                nowBpm,
                nowSplit,
                overrideSplitTime,
                hispeed,
                firstBpm,
                lastBpmTag,
                lastSplitTag,
                lastSplitTagCommIndex
            }
        };
    }

    // 3. Processing sub-notes split by `
    const rawSubNotes = e.includes('`') ? e.split('`') : [e];
    const notesToProcess = [];

    for (let i = 0; i < rawSubNotes.length; i++) {
        const trimmed = rawSubNotes[i].trim();
        if (trimmed === '') {
            if (e.includes('`')) {
                pushWarning('decode.warning.emptyBacktickNote', {}, 'Empty note detected in backticks', { errpos: noteCommaIndex });
            }
        } else {
            notesToProcess.push({ raw: trimmed, time: e.includes('`') ? nowTime + i * 0.001 : nowTime });
        }
    }

    for (const { raw: rawItem, time } of notesToProcess) {
        let raw = rawItem;
        const splitrRaw = raw.includes('/') ? raw.split('/') : [raw];
        let hasEmptySplit = false;
        const splitr = [];

        for (let i = 0; i < splitrRaw.length; i++) {
            const item = splitrRaw[i].trim();
            if (item === '') {
                hasEmptySplit = true;
            } else {
                splitr.push(item);
            }
        }

        if (hasEmptySplit) {
            pushWarning('decode.warning.emptySplitNote', {}, 'Empty note detected in split', { errpos: noteCommaIndex });
        }

        // 以斜線分隔的同位置音符重疊（例如 "3/3"、"3/3h"、"1/1-5"、"A1/A1"），與省略斜線的 "33" 同樣視為重疊。
        // 僅 Slide 軌跡（非星頭）允許互相疊合；共用同一星頭位置的多條 Slide 視為同一星頭，不算重疊。
        // 無頭/隱藏星頭 Slide（星頭含 '?' 或 '!'，且未與 '@' 衝突）不產生星頭音符，亦不算重疊。
        if (splitr.length > 1) {
            const seenSlots = new Map();
            for (const item of splitr) {
                const touchHead = item.match(/^([ABCDE])(\d?)/);
                let slot;
                let isSlideHead = false;
                if (touchHead) {
                    slot = touchHead[1] === 'C' ? 'C' : touchHead[1] + touchHead[2];
                } else if (/^[1-8](?!\d)/.test(item)) {
                    slot = item.charAt(0);
                    const slideIdx = item.search(REGEX_SLIDE_SYMBOL);
                    if (slideIdx !== -1) {
                        const headPart = item.slice(0, slideIdx);
                        if ((headPart.includes('?') || headPart.includes('!')) && !headPart.includes('@')) {
                            continue;
                        }
                        isSlideHead = true;
                    }
                } else {
                    continue;
                }
                const prevIsSlideHead = seenSlots.get(slot);
                if (prevIsSlideHead !== undefined && !(prevIsSlideHead && isSlideHead)) {
                    pushWarning('decode.warning.overlappingNotePosition', { note: raw }, `Overlapping note position: "${raw}"`, { errpos: noteCommaIndex });
                    break;
                }
                seenSlots.set(slot, isSlideHead);
            }
        }

        // Handle shorthand double tap e.g. "11" or "22"
        if (splitr.length === 1 && !isNaN(splitr[0]) && splitr[0].length === 2) {
            const s = splitr[0];
            if (s.charAt(0) === s.charAt(1)) {
                pushWarning('decode.warning.overlappingNotePosition', { note: s }, `Overlapping note position: "${s}"`, { errpos: noteCommaIndex });
                continue;
            }
            const p1 = parseInt(s.charAt(0)), p2 = parseInt(s.charAt(1));
            if (p1 < 1 || p1 > 8 || p2 < 1 || p2 > 8) {
                pushError('decode.warning.invalidNotePosition', { note: s }, `Invalid note position: "${s}"`, { errpos: noteCommaIndex });
                continue;
            }
            commaNotes.push({
                pos: p1,
                props: eventProps.length > 0 ? eventProps : null,
                hispeed: eventHispeed !== null ? eventHispeed : hispeed,
                size: eventSize !== null ? eventSize : null,
                color: eventColor !== null ? eventColor : null,
                alpha: eventAlpha !== null ? eventAlpha : null,
                angle: eventAngle !== null ? eventAngle : null,
                isFake: eventFake === true,
                isDouble: true, time, type: 'tap', index: noteCommaIndex,
                isBreak: false, isHold: false, isMine: false, isEx: false
            }, {
                pos: p2,
                props: eventProps.length > 0 ? eventProps : null,
                hispeed: eventHispeed !== null ? eventHispeed : hispeed,
                size: eventSize !== null ? eventSize : null,
                color: eventColor !== null ? eventColor : null,
                alpha: eventAlpha !== null ? eventAlpha : null,
                angle: eventAngle !== null ? eventAngle : null,
                isFake: eventFake === true,
                isDouble: true, time, type: 'tap', index: noteCommaIndex,
                isBreak: false, isHold: false, isMine: false, isEx: false
            });
            tapCounts += 2;
            if (time > maxEndTime) maxEndTime = time;
            continue;
        }

        let doubleSlideCount = 0;
        if (splitr.length > 1) {
            for (const p of splitr) {
                if (p.match(REGEX_SLIDE_SYMBOL)) {
                    doubleSlideCount++;
                    if (doubleSlideCount > 1) break;
                }
            }
        }
        const doubleSlide = doubleSlideCount > 1;

        for (let noteStr of splitr) {
            const posMatch = noteStr.match(REGEX_POS_MATCH);
            const touchMatch = noteStr.match(REGEX_TOUCH_MATCH);

            if (!(posMatch || touchMatch)) {
                pushError('decode.warning.invalidNoteFormat', { note: noteStr }, `Invalid note format: "${noteStr}"`, { errpos: noteCommaIndex });
                continue;
            }

            const slideMatch = noteStr.match(REGEX_SLIDE_SYMBOL);

            // Validation check for remaining invalid characters
            let tempCheck = noteStr
                .replace(REGEX_POS_TOUCH_PREFIX, '')
                .replace(REGEX_SLIDE_PATTERN, '')
                .replace(REGEX_BRACKET_CONTENT, '')
                .replace(REGEX_VALID_FLAGS, '');

            if (tempCheck.length > 0) {
                pushError('decode.warning.invalidCharacters', { chars: tempCheck, note: noteStr }, `Invalid character(s) "${tempCheck}" detected in note "${noteStr}"`, { errpos: noteCommaIndex });
                continue;
            }

            let pos, touchPos = null, type = 'tap';
            if (touchMatch) {
                if (touchMatch[0] === 'C') {
                    touchPos = 'C';
                    pos = 1;
                } else {
                    touchPos = touchMatch[1];
                    pos = parseInt(touchMatch[2]);
                    if (pos < 1 || pos > 8) {
                        pushError('decode.warning.invalidTouchPosition', { note: noteStr }, `Invalid touch position: "${noteStr}"`, { errpos: noteCommaIndex });
                        continue;
                    }
                }
                type = 'touch';
                touchCounts++;
            } else {
                pos = parseInt(posMatch[0]);
                if (pos < 1 || pos > 8) {
                    pushError('decode.warning.invalidNotePosition', { note: noteStr }, `Invalid note position: "${noteStr}"`, { errpos: noteCommaIndex });
                    continue;
                }
                tapCounts++;
            }

            const noteObj = {
                pos,
                props: eventProps.length > 0 ? eventProps : null,
                hispeed: eventHispeed !== null ? eventHispeed : hispeed,
                size: eventSize !== null ? eventSize : null,
                color: eventColor !== null ? eventColor : null,
                alpha: eventAlpha !== null ? eventAlpha : null,
                angle: eventAngle !== null ? eventAngle : null,
                isFake: eventFake === true,
                touchPos,
                isDouble: splitr.length > 1,
                time,
                type,
                index: noteCommaIndex,
                isBreak: false,
                isHold: false,
                isMine: false,
                isEx: false
            };

            // Check Flags
            if (!noteStr.includes('h') && !slideMatch && (noteStr.includes('[') || noteStr.includes(']'))) {
                pushWarning('decode.warning.invalidTapBrackets', { note: noteStr }, `Invalid brackets in tap note "${noteStr}"`, { errpos: noteCommaIndex });
                continue;
            }

            if (noteStr.includes('b') && !slideMatch) {
                noteObj.isBreak = true;
                breakCounts++;
                if (touchMatch) {
                    touchCounts--;
                } else {
                    tapCounts--;
                }
                noteStr = noteStr.replace(/b/g, '');
            }

            if (noteStr.includes('m') && !slideMatch) {
                noteObj.isMine = true;
                noteStr = noteStr.replace(/m/g, '');
            }

            if (noteStr.includes('$')) {
                if (slideMatch) pushWarning('decode.warning.redundantStarOnSlide', {}, "Slide already has a star! Flag '$' is unnecessary", { errpos: noteCommaIndex });
                if (touchMatch) {
                    pushWarning('decode.warning.starInTouch', {}, "Star flag '$' is not allowed in touch notes", { errpos: noteCommaIndex });
                    continue;
                }
                if (noteStr.includes('h')) {
                    pushWarning('decode.warning.starInHold', {}, "Star flag '$' is not allowed in hold notes", { errpos: noteCommaIndex });
                    continue;
                }
                noteObj.isStar = true;
                noteStr = noteStr.replace(/\$/g, '');
            }

            if (noteStr.includes('x')) {
                noteObj.isEx = true;
                noteStr = noteStr.replace(/x/g, '');
            }

            if (noteStr.includes('f')) {
                if (!slideMatch && touchMatch) {
                    noteObj.isHanabi = true;
                    if (noteStr.replace(/f/, '').includes('f')) {
                        pushWarning('decode.warning.multipleHanabi', {}, "Multiple Hanabi flags 'f' detected", { errpos: noteCommaIndex });
                        continue;
                    }
                } else {
                    pushWarning('decode.warning.hanabiNotAllowed', {}, "Hanabi flag 'f' is only allowed in touch notes", { errpos: noteCommaIndex });
                    continue;
                }
            }

            if (noteStr.includes('h')) {
                if (slideMatch) {
                    pushWarning('decode.warning.holdInSlide', {}, "Hold flag 'h' is not allowed in slide notes", { errpos: noteCommaIndex });
                    continue;
                }
                noteObj.isHold = true;
                if (noteObj.type !== 'touch') noteObj.type = 'hold';

                const match = noteStr.match(REGEX_SINGLE_BRACKET);
                const residue = noteStr.replace(REGEX_SINGLE_BRACKET, '').replace(/h/, '');
                if (residue.includes('h') || residue.includes('[') || residue.includes(']') || !(residue.match(/^\d$/) || touchMatch)) {
                    pushWarning('decode.warning.invalidHoldFormat', { note: noteStr }, `Invalid format in hold note "${noteStr}"`, { errpos: noteCommaIndex });
                    if (noteObj.isBreak) {
                        breakCounts--;
                    } else if (touchMatch) {
                        touchCounts--;
                    } else {
                        tapCounts--;
                    }
                    continue;
                }

                noteObj.holdDuration = 1e-4;
                if (match) {
                    const durationStr = match[1].trim();
                    const holdRes = parseHoldTime(durationStr, nowBpm);
                    if (holdRes.time < 0 || isNaN(holdRes.time) || !isFinite(holdRes.time)) {
                        pushError(
                            'decode.warning.invalidHoldDuration',
                            { reason: holdRes.error || 'Invalid hold syntax' },
                            holdRes.error || 'Invalid hold syntax in note',
                            { errpos: noteCommaIndex },
                            { reasonCode: holdRes.errorCode, reasonParams: holdRes.errorParams }
                        );
                        if (noteObj.isBreak) {
                            breakCounts--;
                        } else if (touchMatch) {
                            touchCounts--;
                        } else {
                            tapCounts--;
                        }
                        continue;
                    }
                    const duration = holdRes.time;
                    noteObj.holdDuration = (duration > 0) ? duration : 1e-4;
                    if (duration + noteObj.time > maxEndTime) maxEndTime = duration + noteObj.time;
                }

                if (!noteObj.isBreak) {
                    holdCounts++;
                    if (noteObj.type === 'touch') {
                        touchCounts--;
                    } else {
                        tapCounts--;
                    }
                }
            }

            if (noteStr.includes('@') && !slideMatch) {
                pushWarning('decode.warning.starFlagNotAllowed', { flag: '@' }, "Star flag '@' is not allowed in other notes", { errpos: noteCommaIndex });
                continue;
            }
            if (noteStr.includes('!') && !slideMatch) {
                pushWarning('decode.warning.starFlagNotAllowed', { flag: '!' }, "Star flag '!' is not allowed in other notes", { errpos: noteCommaIndex });
                continue;
            }
            if (noteStr.includes('?') && !slideMatch) {
                pushWarning('decode.warning.starFlagNotAllowed', { flag: '?' }, "Star flag '?' is not allowed in other notes", { errpos: noteCommaIndex });
                continue;
            }

            let noHeadSlide = false, hideHeadSlide = false;

            if (slideMatch && !noteStr.includes('h')) {
                let sameTimeSlide = false;
                let slideParts;

                if (noteStr.includes('*')) {
                    const p = noteStr.split('*').map(s => s.trim());
                    for (let i = 1; i < p.length; i++) {
                        if (!/^\d/.test(p[i])) {
                            p[i] = noteObj.pos + p[i];
                        }
                    }
                    slideParts = p;
                } else {
                    slideParts = [noteStr];
                }

                if (slideParts.length > 1) {
                    sameTimeSlide = true;
                    noteObj.isMultiple = true;
                }

                for (let i = 0; i < slideParts.length; i++) {
                    const slidePart = slideParts[i];

                    const timeMatches = slidePart.match(REGEX_BRACKET_CONTENT);
                    if (!timeMatches) {
                        pushWarning('decode.warning.missingSlideTime', {}, 'Missing slide duration format', { errpos: noteCommaIndex });
                        continue;
                    }

                    const timeValues = timeMatches.map(m => m.slice(1, -1));
                    const residue = slidePart.replace(REGEX_BRACKET_CONTENT, '');
                    if (residue.includes('[') || residue.includes(']')) {
                        pushError('decode.warning.invalidSlideTimeBrackets', {}, 'Invalid or empty time brackets in slide note', { errpos: noteCommaIndex });
                        continue;
                    }

                    const slidePartMatch = residue.match(REGEX_SLIDE_SYMBOL);
                    if (!slidePartMatch) {
                        pushWarning('decode.warning.missingSlideType', {}, 'Missing slide type in slide note', { errpos: noteCommaIndex });
                        continue;
                    }
                    noteObj.isStar = true;

                    const p = residue.split(REGEX_SLIDE_SYMBOL).filter((_, idx) => idx % 2 === 0);

                    if (p[0].includes('b')) {
                        noteObj.isBreak = true;
                        p[0] = p[0].replace(/b/g, '');
                        breakCounts++;
                        tapCounts--;
                    }
                    if (p[0].includes('m')) {
                        noteObj.isMine = true;
                        p[0] = p[0].replace(/m/g, '');
                    }
                    if (p[0].includes('@')) {
                        noteObj.isStar = false;
                        p[0] = p[0].replace(/@/g, '');
                    }
                    if (p[0].includes('?')) {
                        if (!noteObj.isStar) {
                            pushWarning('decode.warning.atFlagConflict', {}, "Star flag '@' at here is not allowed", { errpos: noteCommaIndex });
                            continue;
                        }
                        noHeadSlide = true;
                        p[0] = p[0].replace(/\?/g, '');
                        tapCounts--;
                    }
                    if (p[0].includes('!')) {
                        if (!noteObj.isStar) {
                            pushWarning('decode.warning.atFlagConflict', {}, "Star flag '@' at here is not allowed", { errpos: noteCommaIndex });
                            continue;
                        }
                        if (noHeadSlide) {
                            pushWarning('decode.warning.contradictoryHeadFlags', {}, "Using '!' and '?' at the same time is contradictory", { errpos: noteCommaIndex });
                        }
                        hideHeadSlide = true;
                        p[0] = p[0].replace(/!/g, '');
                    }

                    const isSlideBreak = p.some(part => part && part.includes('b'));
                    const isSlideMine = p.some(part => part && part.includes('m'));

                    if (isSlideBreak) {
                        for (let j = 0; j < p.length; j++) {
                            if (!p[j]) continue;
                            if (p[j].startsWith('b')) pushWarning('decode.warning.breakFlagPosition', {}, "Not recommended to write break flag 'b' here; place it at the end of the slide segment", { errpos: noteCommaIndex });
                            p[j] = p[j].replace(/b/g, '');
                        }
                    }
                    if (isSlideMine) {
                        for (let j = 0; j < p.length; j++) {
                            if (!p[j]) continue;
                            if (p[j].startsWith('m')) pushWarning('decode.warning.mineFlagPosition', {}, "Not recommended to write mine flag 'm' here; place it at the end of the slide segment", { errpos: noteCommaIndex });
                            p[j] = p[j].replace(/m/g, '');
                        }
                    }

                    let d = 0, dlay = 0;
                    let timeError = false;

                    for (let j = 0; j < timeValues.length; j++) {
                        const slideRes = parseSlideTime(timeValues[j], nowBpm);
                        if (slideRes.time < 0 || isNaN(slideRes.time) || !isFinite(slideRes.time)) {
                            pushError(
                                'decode.warning.invalidSlideDuration',
                                { reason: slideRes.error || 'Invalid slide duration' },
                                slideRes.error || 'Invalid time format in slide note',
                                { errpos: noteCommaIndex },
                                { reasonCode: slideRes.errorCode, reasonParams: slideRes.errorParams }
                            );
                            timeError = true;
                            break;
                        }
                        if (j === 0) dlay = slideRes.delay;
                        d += slideRes.time;
                    }
                    if (timeError) continue;

                    const segments = [];
                    let segError = false;

                    for (let j = 0; j < slidePartMatch.length; j++) {
                        const slideType = slidePartMatch[j];
                        const head = j === 0 ? noteObj.pos : (p[j] && p[j].length > 0 ? parseInt(p[j].slice(-1)) : NaN);
                        const part = p[j + 1];
                        if (!part || typeof part.slice !== 'function' || part.length === 0) {
                            segError = true;
                            break;
                        }
                        const end = parseInt(part.slice(-1));
                        const mid = part.length > 1 ? parseInt(part.slice(-2, -1)) : undefined;

                        if (isNaN(head) || head < 1 || head > 8 || isNaN(end) || end < 1 || end > 8) {
                            segError = true;
                            break;
                        }
                        if ((slideType === 'V' && mid === undefined) || (mid !== undefined && (isNaN(mid) || mid < 1 || mid > 8))) {
                            segError = true;
                            break;
                        }

                        const res = getSlidePath(head, end, slideType, mid);
                        if (res.illegal) {
                            pushWarning('decode.warning.illegalSlidePath', { slide: `${head}${slideType}${mid ?? ''}${end}` }, `Illegal slide ${head}${slideType}${mid ?? ''}${end}`, { errpos: noteCommaIndex });
                        }
                        segments.push({
                            head, end, mid, type: slideType, path: res.path, len: res.path.totalLength, illegal: res.illegal, additional: res.additional
                        });
                    }

                    if (segError) {
                        pushWarning('decode.warning.invalidSlidePositions', {}, 'Invalid slide positions', { errpos: noteCommaIndex });
                        continue;
                    }

                    if (segments.some(s => (s.mid && s.type !== 'V') || (s.type === 'V' && !s.mid))) {
                        pushWarning('decode.warning.invalidSlidePositions', {}, 'Invalid slide positions', { errpos: noteCommaIndex });
                        continue;
                    }

                    const totalLen = segments.reduce((sum, s) => sum + s.len, 0);
                    let currentDelay = dlay;
                    let cullSkipSum = 0;
                    const chainGroup = [];

                    for (let index = 0; index < segments.length; index++) {
                        const seg = segments[index];
                        const segmentDuration = totalLen > 0 ? d * (seg.len / totalLen) : d / segments.length;

                        if (index === 0) {
                            noteObj.slideDuration = segmentDuration;
                        }
                        cullSkipSum += segmentDuration;

                        const slideNoteObj = {
                            type: 'slide',
                            index: noteObj.index,
                            props: noteObj.props,
                            hispeed: noteObj.hispeed,
                            size: noteObj.size,
                            color: noteObj.color,
                            alpha: noteObj.alpha,
                            angle: noteObj.angle,
                            isFake: noteObj.isFake,
                            pos: seg.head,
                            firstSlide: index === 0,
                            lastSlide: index === segments.length - 1,
                            chainGroup,
                            chainIndex: index,
                            chainLength: segments.length,
                            noHead: noHeadSlide,
                            hideHead: hideHeadSlide ? true : index !== 0,
                            isDouble: sameTimeSlide || doubleSlide,
                            isBreak: isSlideBreak,
                            isHold: false,
                            isMine: isSlideMine,
                            isEx: false,
                            slideEnd: seg.end,
                            slideMid: seg.mid,
                            slideType: seg.type,
                            path: seg.path,
                            wPaths: seg.additional,
                            time: noteObj.time,
                            slideDelay: currentDelay,
                            slideDuration: segmentDuration,
                            isIllegal: seg.illegal,
                            cullSkipExtend: d - cullSkipSum,
                            endTangent: seg.path.endTangent(),
                        };
                        chainGroup.push(slideNoteObj);
                        commaNotes.push(slideNoteObj);

                        if (index === segments.length - 1) {
                            if (isSlideBreak) breakCounts++;
                            else slideCounts++;
                        }

                        if (noteObj.time + currentDelay + segmentDuration > maxEndTime) {
                            maxEndTime = noteObj.time + currentDelay + segmentDuration;
                        }
                        currentDelay += segmentDuration;
                    }
                }
            }

            if (!(noHeadSlide || hideHeadSlide)) {
                commaNotes.push(noteObj);
            }
        }
    }

    return {
        rawPart: e,
        commaIndex: noteCommaIndex,
        startTime: nowTime,
        duration: commaDuration,
        notes: commaNotes,
        counts: eventFake === true
            ? { tap: 0, hold: 0, slide: 0, touch: 0, break: 0 }
            : { tap: tapCounts, hold: holdCounts, slide: slideCounts, touch: touchCounts, break: breakCounts },
        maxEndTime,
        hasTimingChange,
        stateOut: {
            nowTime: nowTime + commaDuration,
            nowBpm,
            nowSplit,
            overrideSplitTime,
            hispeed,
            firstBpm,
            lastBpmTag,
            lastSplitTag,
            lastSplitTagCommIndex
        }
    };
}

/**
 * 執行完整的全量解析並建構 Block 快取清單
 */
function executeFullDecode(raw, splitParts, baseOffset, options, hasTrailingTerminator = false) {
    const notes = [];
    const tags = [];
    let firstBpm = null;
    let endTime = 0;
    const indexToTime = [];
    const blocks = [];

    let tapCounts = 0, holdCounts = 0, slideCounts = 0, touchCounts = 0, breakCounts = 0;

    let currentState = {
        nowTime: 0,
        nowBpm: 60,
        nowSplit: 4,
        overrideSplitTime: null,
        hispeed: 1,
        firstBpm: null,
        lastBpmTag: -1,
        lastSplitTag: -1,
        lastSplitTagCommIndex: -1
    };

    const context = {
        baseOffset,
        tags
    };

    for (let i = 0; i < splitParts.length; i++) {
        const part = splitParts[i];
        indexToTime[i] = currentState.nowTime;

        const block = decodeCommaBlock(part, i, currentState, context);
        blocks.push(block);

        if (block.notes.length > 0) {
            for (let n = 0; n < block.notes.length; n++) {
                notes.push(block.notes[n]);
            }
        }

        tapCounts += block.counts.tap;
        holdCounts += block.counts.hold;
        slideCounts += block.counts.slide;
        touchCounts += block.counts.touch;
        breakCounts += block.counts.break;

        if (block.maxEndTime > endTime) {
            endTime = block.maxEndTime;
        }

        currentState = block.stateOut;
        if (firstBpm === null && currentState.firstBpm !== null) {
            firstBpm = currentState.firstBpm;
        }
    }

    if (!hasTrailingTerminator && splitParts.length > 0) {
        const lastIdx = splitParts.length - 1;
        const lastBlock = blocks[lastIdx];
        if (lastBlock && lastBlock.notes.length > 0) {
            pushWarning(
                'decode.warning.missingTrailingComma',
                {},
                'Missing trailing comma after note',
                { errpos: lastIdx }
            );
        }
    }

    indexToTime[splitParts.length] = currentState.nowTime;
    if (currentState.nowTime > endTime) endTime = currentState.nowTime;

    if (options && options.debug) {
        if (errs.length > 0) {
            console.error("Decoding finished with errors:", errs);
        }
        if (warns.length > 0) {
            console.warn("Decoding finished with warnings:", warns);
        }
        console.group("Decoded Notes:");
        console.log("notes: ", notes);
        console.log("endTime: ", endTime);
        console.log(
            `tap: ${tapCounts},
hold: ${holdCounts},
slide: ${slideCounts},
touch: ${touchCounts},
break: ${breakCounts}`
        );
        console.log(tags);
        console.groupEnd();
    }

    const allPositions = [];
    const seenPos = new Set();
    for (const p of errpos) {
        if (!seenPos.has(p)) {
            seenPos.add(p);
            allPositions.push(p);
        }
    }
    for (const p of warnpos) {
        if (!seenPos.has(p)) {
            seenPos.add(p);
            allPositions.push(p);
        }
    }

    const notesCounts = {
        tap: tapCounts,
        hold: holdCounts,
        slide: slideCounts,
        touch: touchCounts,
        break: breakCounts,
    };
    const scoreTotals = buildPlayScoreRes(notesCounts);
    const result = {
        notes,
        endTime,
        tags,
        bpm: firstBpm || 60,
        baseOffset,
        notesCounts,
        allPerfectScore: scoreTotals.allPerfectScore,
        breakBonusScore: scoreTotals.breakBonusScore,
        score: scoreTotals.allPerfectScore,
        failed: false,
        errors: errs,
        errorItems: errItems,
        errorPositions: errpos,
        warnings: warns,
        warningItems: warnItems,
        warningPositions: warnpos,
        errpositions: allPositions,
        indexToTime,
    };

    _incrementalCache.raw = raw;
    _incrementalCache.baseOffset = baseOffset;
    _incrementalCache.splitParts = splitParts;
    _incrementalCache.blocks = blocks;
    _incrementalCache.result = result;

    return result;
}

/**
 * Decodes Simai chart data into structured note, tag, and timing data.
 * @param {string} data Raw Simai chart string
 * @param {boolean} baseOffset Whether to compute initial offset based on first BPM tag
 * @param {Object} options 解析選項 (如 enableSyntaxCheck, disableSyntaxCheck, forceFull, debug)
 */
export function simaiDecode(data = "", baseOffset = true, options = {}) {
    if (options && typeof options.enableSyntaxCheck === 'boolean') {
        _disableSyntaxCheck = !options.enableSyntaxCheck;
    } else {
        _disableSyntaxCheck = !!(options && options.disableSyntaxCheck);
    }
    errs = [];
    errpos = [];
    errItems = [];
    warns = [];
    warnpos = [];
    warnItems = [];
    _diagnosticKeys.clear();

    const raw = data
        .replace(REGEX_MULTILINE_COMMENT, "")
        .replace(REGEX_COMMENT, "")
        .replace(REGEX_WHITESPACE, '');
    if (raw === '') {
        clearIncrementalCache();
        return {
            notes: [],
            endTime: 0,
            tags: [],
            bpm: 60,
            baseOffset,
            notesCounts: {
                tap: 0,
                hold: 0,
                slide: 0,
                touch: 0,
                break: 0,
            },
            allPerfectScore: 0,
            breakBonusScore: 0,
            score: 0,
            failed: false,
            errors: [],
            errorItems: [],
            errorPositions: [],
            warnings: [],
            warningItems: [],
            warningPositions: [],
            errpositions: [],
            indexToTime: [],
        };
    }

    // 檢查情境 1: 內容與 offset 完全一致，直接返回快取結果
    if (
        !options.forceFull &&
        _incrementalCache.raw === raw &&
        _incrementalCache.baseOffset === baseOffset &&
        _incrementalCache.result
    ) {
        return { ..._incrementalCache.result };
    }

    const { parts: splitParts, unclosed } = splitChartByComma(raw);
    const lastPart = splitParts[splitParts.length - 1];
    const hasTrailingTerminator = (raw.endsWith(',') && lastPart === '') || (raw.endsWith('E') && lastPart === 'E');
    if (hasTrailingTerminator) {
        splitParts.pop();
    }
    _sp = splitParts;

    for (const item of unclosed) {
        if (item.type === 'paren') {
            pushError('decode.error.unclosedBpmTag', {}, "Unclosed BPM tag '('", { errpos: item.commaIndex });
        } else if (item.type === 'brace') {
            pushError('decode.error.unclosedSplitTag', {}, "Unclosed split tag '{'", { errpos: item.commaIndex });
        } else if (item.type === 'bracket') {
            pushError('decode.error.unclosedBracket', {}, "Unclosed bracket '['", { errpos: item.commaIndex });
        }
    }

    return executeFullDecode(raw, splitParts, baseOffset, options, hasTrailingTerminator);
}
