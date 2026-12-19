/**
 * slideEditorModal.js
 * 
 * 視覺化編輯器 - 滑星軌跡編輯視窗 (Material Design 原生 HTML + CSS)
 * 支援多段複合滑星切換編輯、純 simai 連接符形狀選擇、合規終點鍵位選擇、增減段落
 * 置頂固定預覽窗直接採用主渲染器 (SimaiRenderer) 繪製
 */

import { popupWindow } from '../helper.js';
import { SimaiRenderer } from '../renderer.js';
import { simaiDecode } from '../decode.js';
import { t } from '../i18n.js';

/**
 * 軌跡形狀符號清單 (純 simai 連接符，無多餘描述)
 */
const SLIDE_PATTERNS = ['-', '>', '<', '^', 'v', 'p', 'q', 'pp', 'qq', 's', 'z', 'w', 'V'];

/**
 * 判定給定起點、終點與形狀是否為 maimai 合法滑星軌跡
 * @param {number} start 起點鍵位 (1-8)
 * @param {number} end 終點鍵位 (1-8)
 * @param {string} type 軌跡符號
 * @param {number|null} [mid=null] 中繼點鍵位 (僅 V 字折角需要)
 * @returns {boolean} 是否合法
 */
export function isSlideLegal(start, end, type, mid = null) {
    if (!start || !end || start < 1 || start > 8 || end < 1 || end > 8) return false;
    const c = (end - start + 8) % 8;
    const e = (start === end);

    switch (type) {
        case '-':
            // 直線：不可為相鄰鍵 (距離 1 或 7) 或自身
            return !(c === 1 || c === 7 || e);
        case '^':
            // 折線：不可為對向鍵 (距離 4) 或自身
            return !(c === 4 || e);
        case '>':
        case '<':
            // 圓弧：允許同鍵 (繞圓 360 度一整圈回到自身鍵位)
            return true;
        case 'v':
            // V 字形：不可為對向鍵 (距離 4) 或自身
            return !(c === 4 || e);
        case 's':
        case 'z':
        case 'w':
            // S 形、反 S 形、扇形：必須為正對向鍵 (距離 4) 且不可為自身
            return (c === 4 && !e);
        case 'p':
        case 'q':
        case 'pp':
        case 'qq':
            // 大圓弧、雙圓弧：允許自身鍵 (繞圈回到原鍵)
            return true;
        case 'V': {
            if (mid === null || mid === undefined) {
                for (let testMid = 1; testMid <= 8; testMid++) {
                    if (isSlideLegal(start, end, 'V', testMid)) return true;
                }
                return false;
            }
            const s = (start - mid + 8) % 8;
            const m = (mid - end + 8) % 8;
            if (
                (s !== 2 && s !== 6) || e ||
                mid === end || start === mid ||
                (s === 2 && !(m >= 2 && m <= 5)) ||
                (s === 6 && !(m >= 3 && m <= 6))
            ) {
                return false;
            }
            return true;
        }
        default:
            return true;
    }
}

/**
 * 判定給定起點與中繼點是否為合法大 V 中繼點位 (起點 +2 或 -2)
 * @param {number} start 起點鍵位 (1-8)
 * @param {number} mid 中繼點鍵位 (1-8)
 * @returns {boolean} 是否為合法中繼點
 */
export function isLegalVMid(start, mid) {
    if (!start || !mid || start < 1 || start > 8 || mid < 1 || mid > 8) return false;
    const diff = (start - mid + 8) % 8;
    return diff === 2 || diff === 6;
}

/**
 * 取得指定起點的合法中繼點，若 fallbackMid 為合法點位則回傳 fallbackMid，否則預設回傳起點 +2
 * @param {number} start 起點鍵位 (1-8)
 * @param {number|null} [fallbackMid=null] 備選中繼點
 * @returns {number} 合法中繼點 (1-8)
 */
export function getLegalVMid(start, fallbackMid = null) {
    if (fallbackMid && isLegalVMid(start, fallbackMid)) return fallbackMid;
    return ((start - 1 + 2) % 8) + 1;
}

/**
 * 尋找指定起點與形狀的第一個合法終點
 * @param {number} start 起點鍵位
 * @param {string} type 軌跡形狀
 * @param {number} fallback 當前終點
 * @param {number|null} mid 中繼點
 * @returns {number} 合法終點鍵位
 */
function findLegalEnd(start, type, fallback = 1, mid = null) {
    const validMid = (type === 'V') ? getLegalVMid(start, mid) : mid;
    if (isSlideLegal(start, fallback, type, validMid)) return fallback;
    for (let test = 1; test <= 8; test++) {
        if (isSlideLegal(start, test, type, validMid)) return test;
    }
    return fallback;
}

/**
 * 解析單一條滑線的段落 (不含起點鍵位與旗標)
 * @param {string} residue 軌跡字串 (如 "-4", ">3-5", "V24")
 * @param {number} headLane 起點鍵位 (1-8)
 * @returns {Array<{type: string, mid?: number, end: number}>}
 */
function parseSegmentsFromResidue(residue, headLane) {
    const segments = [];
    const REGEX_SEG = /((?:pp)|(?:qq)|[-<>^vpqszVw])(\d+)/g;
    let match;

    while ((match = REGEX_SEG.exec(residue)) !== null) {
        const type = match[1];
        const numStr = match[2];
        let mid = undefined;
        let end = 1;

        if (type === 'V') {
            const segStart = segments.length === 0 ? headLane : segments[segments.length - 1].end;
            if (numStr.length >= 2) {
                mid = parseInt(numStr[0], 10);
                end = parseInt(numStr.slice(1), 10);
            } else {
                mid = getLegalVMid(segStart);
                end = parseInt(numStr, 10);
            }
        } else {
            end = parseInt(numStr.slice(-1), 10);
        }

        segments.push({ type, mid, end });
    }

    if (segments.length === 0) {
        const defaultEnd = ((headLane + 3) % 8) + 1;
        segments.push({
            type: '-',
            mid: undefined,
            end: defaultEnd
        });
    }

    return segments;
}

/**
 * 解析滑星時長字串結構
 * @param {string} rawDur 原始時長 (例如 "[4:1]", "[1.5##160#4:1]", "[160#4:1]", "[1.0]")
 * @returns {Object} 時長狀態物件
 */
export function parseSlideDuration(rawDur) {
    const cleanDur = (rawDur || '').replace(/[\[\]]/g, '').trim();
    const state = {
        useCustomWait: false,      // 是否自訂等候時間 (預設 1 拍等候)
        waitSec: 1.0,              // 自訂等候秒數
        slideTracingMode: 'beat',  // 'beat' | 'seconds'
        time: 4,                   // 幾分音符
        beat: 1,                   // 拍數
        slideBpm: '',              // 指定 BPM (選填)
        slideSeconds: 1.0          // 劃動秒數
    };

    if (!cleanDur) return state;

    if (cleanDur.includes('##')) {
        state.useCustomWait = true;
        const parts = cleanDur.split('##');
        state.waitSec = parseFloat(parts[0]) || 1.0;
        let residue = parts[1] || '';
        if (residue.includes('#')) {
            const [bStr, movePart] = residue.split('#');
            state.slideBpm = bStr;
            residue = movePart || '';
        }
        if (residue.includes(':')) {
            state.slideTracingMode = 'beat';
            const [tStr, btStr] = residue.split(':');
            state.time = parseInt(tStr, 10) || 4;
            state.beat = parseInt(btStr, 10) || 1;
        } else {
            state.slideTracingMode = 'seconds';
            state.slideSeconds = parseFloat(residue) || 1.0;
        }
    } else if (cleanDur.includes('#') && cleanDur.includes(':')) {
        // [bpm#t:b]
        state.useCustomWait = false;
        state.slideTracingMode = 'beat';
        const [bStr, tbStr] = cleanDur.split('#');
        state.slideBpm = bStr;
        const [tStr, btStr] = tbStr.split(':');
        state.time = parseInt(tStr, 10) || 4;
        state.beat = parseInt(btStr, 10) || 1;
    } else if (cleanDur.includes('#')) {
        // [bpm#seconds]
        state.useCustomWait = false;
        state.slideTracingMode = 'seconds';
        const [bStr, sStr] = cleanDur.split('#');
        state.slideBpm = bStr;
        state.slideSeconds = parseFloat(sStr) || 1.0;
    } else if (cleanDur.includes(':')) {
        // [t:b]
        state.useCustomWait = false;
        state.slideTracingMode = 'beat';
        const [tStr, btStr] = cleanDur.split(':');
        state.time = parseInt(tStr, 10) || 4;
        state.beat = parseInt(btStr, 10) || 1;
    } else {
        // [seconds]
        state.useCustomWait = false;
        state.slideTracingMode = 'seconds';
        state.slideSeconds = parseFloat(cleanDur) || 1.0;
    }
    return state;
}

/**
 * 組合滑星時長字串
 * @param {Object} state 
 * @returns {string} 包含括號之時長字串 (如 "[4:1]", "[1##1.5]", "[1##160#4:1]")
 */
export function buildSlideDurationString(state) {
    if (!state) return '[4:1]';
    let inner = '';
    const dly = (state.waitSec !== undefined && state.waitSec !== null && state.waitSec !== '') ? state.waitSec : 1.0;

    if (state.slideTracingMode === 'seconds') {
        const dur = (state.slideSeconds !== undefined && state.slideSeconds !== null && state.slideSeconds !== '') ? state.slideSeconds : 1.0;
        if (state.useCustomWait && state.slideBpm) {
            inner = `${dly}##${state.slideBpm}#${dur}`;
        } else if (state.useCustomWait) {
            inner = `${dly}##${dur}`;
        } else if (state.slideBpm) {
            inner = `${state.slideBpm}#${dur}`;
        } else {
            inner = `${dur}`;
        }
    } else {
        // 拍數模式
        if (state.useCustomWait && state.slideBpm) {
            inner = `${dly}##${state.slideBpm}#${state.time}:${state.beat}`;
        } else if (state.useCustomWait) {
            inner = `${dly}##${state.time}:${state.beat}`;
        } else if (state.slideBpm) {
            inner = `${state.slideBpm}#${state.time}:${state.beat}`;
        } else {
            inner = `${state.time}:${state.beat}`;
        }
    }
    return `[${inner}]`;
}

/**
 * 從滑星條身字串中分離效果旗標 ('b' | 'm') 與純軌跡部分
 * @param {string} residue 包含軌跡與可能之旗標 (如 "-4b", ">3-5m")
 * @returns {{ cleanResidue: string, effect: 'none' | 'break' | 'mine' }}
 */
function extractBranchEffect(residue) {
    let effect = 'none';
    let cleanResidue = residue || '';

    // 檢查結尾或段落中是否帶有 b 或 m (在 simai 中代表該滑星條身為 break 或 mine)
    if (/[bm]$/i.test(cleanResidue)) {
        if (/b$/i.test(cleanResidue)) {
            effect = 'break';
            cleanResidue = cleanResidue.replace(/b$/i, '');
        } else if (/m$/i.test(cleanResidue)) {
            effect = 'mine';
            cleanResidue = cleanResidue.replace(/m$/i, '');
        }
    } else if (cleanResidue.includes('b')) {
        effect = 'break';
        cleanResidue = cleanResidue.replace(/b/g, '');
    } else if (cleanResidue.includes('m')) {
        effect = 'mine';
        cleanResidue = cleanResidue.replace(/m/g, '');
    }

    return { cleanResidue, effect };
}

/**
 * 解析滑星字串結構 (支援單滑星與多分支滑星、起點與分支屬性)
 * 例如: "1>2-3<4[4:1]" -> { head: 1, headEffect: 'none', headIsEx: false, branches: [...] }
 * 例如: "1bx-4b[4:1]*-5m[4:1]" -> { head: 1, headEffect: 'break', headIsEx: true, branches: [...] }
 * @param {string} rawPart 
 * @param {number} defaultLane 
 */
export function parseSlideString(rawPart, defaultLane = 1) {
    const clean = (rawPart || '').trim();

    // 以星號 '*' 拆分各分支滑線
    const branchParts = clean.includes('*')
        ? clean.split('*').map(s => s.trim()).filter(Boolean)
        : (clean ? [clean] : []);

    let head = defaultLane;
    let headEffect = 'none'; // 'none' | 'break' | 'mine'
    let headIsEx = false;
    let headSpecial = '';    // 保留 @, ?, ! 等特殊標記
    const branches = [];

    // 解析第 0 分支 (包含音符起點鍵位與前綴旗標)
    const part0 = branchParts[0] || '';
    const bracket0 = part0.match(/\[([^\]]*)\]/);
    const duration0 = bracket0 ? bracket0[0] : '';
    let residue0 = part0.replace(/\[[^\]]*\]/g, '');

    const headMatch = residue0.match(/^(\d)([bm@?!x]*)/);
    if (headMatch) {
        head = parseInt(headMatch[1], 10);
        const flags = headMatch[2] || '';
        if (flags.includes('b')) headEffect = 'break';
        else if (flags.includes('m')) headEffect = 'mine';
        if (flags.includes('x')) headIsEx = true;
        headSpecial = flags.replace(/[bmx]/g, '');
        residue0 = residue0.slice(headMatch[0].length);
    } else {
        const laneMatch = residue0.match(/^\d+/);
        if (laneMatch) {
            head = parseInt(laneMatch[0], 10);
            residue0 = residue0.slice(laneMatch[0].length);
        }
    }

    const { cleanResidue: cRes0, effect: eff0 } = extractBranchEffect(residue0);
    const durState0 = parseSlideDuration(duration0 || '[4:1]');
    branches.push({
        segments: parseSegmentsFromResidue(cRes0, head),
        duration: buildSlideDurationString(durState0),
        durState: durState0,
        effect: eff0
    });

    // 解析第 1..N 分支
    for (let i = 1; i < branchParts.length; i++) {
        const partI = branchParts[i];
        const bracketI = partI.match(/\[([^\]]*)\]/);
        const durationI = bracketI ? bracketI[0] : (duration0 || '');
        let residueI = partI.replace(/\[[^\]]*\]/g, '');

        // 若使用者在星號後贅帶了起點鍵位 (如 *1-5)，先剝除贅帶的起點鍵位
        if (residueI.startsWith(String(head))) {
            residueI = residueI.slice(String(head).length);
        }

        const { cleanResidue: cResI, effect: effI } = extractBranchEffect(residueI);
        const durStateI = parseSlideDuration(durationI || duration0 || '[4:1]');
        branches.push({
            segments: parseSegmentsFromResidue(cResI, head),
            duration: buildSlideDurationString(durStateI),
            durState: durStateI,
            effect: effI
        });
    }

    if (branches.length === 0) {
        const defaultDurState = parseSlideDuration(duration0 || '[4:1]');
        branches.push({
            segments: parseSegmentsFromResidue('', head),
            duration: buildSlideDurationString(defaultDurState),
            durState: defaultDurState,
            effect: 'none'
        });
    }

    return {
        head,
        headEffect,
        headIsEx,
        headSpecial,
        branches,
        get prefixFlags() {
            let f = '';
            if (this.headEffect === 'break') f += 'b';
            else if (this.headEffect === 'mine') f += 'm';
            if (this.headIsEx) f += 'x';
            if (this.headSpecial) f += this.headSpecial;
            return f;
        },
        get segments() { return this.branches[0]?.segments || []; },
        get duration() { return this.branches[0]?.duration || ''; }
    };
}

/**
 * 組合滑星字串 (支援多分支滑星、起點與分支效果)
 * @param {Object} data 
 * @returns {string}
 */
export function buildSlideString(data) {
    const { head, headEffect = 'none', headIsEx = false, headSpecial = '', branches } = data;
    let headFlags = '';
    if (headEffect === 'break') headFlags += 'b';
    else if (headEffect === 'mine') headFlags += 'm';
    if (headIsEx) headFlags += 'x';
    if (headSpecial) headFlags += headSpecial;
    if (!headFlags && data.prefixFlags) headFlags = data.prefixFlags;

    if (!branches || branches.length === 0) {
        return `${head}${headFlags}`;
    }

    return branches.map((branch, bIdx) => {
        let segStr = '';
        for (const seg of branch.segments) {
            if (seg.type === 'V') {
                const midStr = seg.mid !== undefined ? String(seg.mid) : '';
                segStr += `${seg.type}${midStr}${seg.end}`;
            } else {
                segStr += `${seg.type}${seg.end}`;
            }
        }
        let branchFlag = '';
        if (branch.effect === 'break') branchFlag = 'b';
        else if (branch.effect === 'mine') branchFlag = 'm';

        const durStr = branch.duration || '';
        if (bIdx === 0) {
            return `${head}${headFlags}${segStr}${branchFlag}${durStr}`;
        } else {
            return `*${segStr}${branchFlag}${durStr}`;
        }
    }).join('');
}

/**
 * 注入編輯器專屬 Material Design 樣式
 */
function ensureSlideEditorStyles() {
    const styleId = 'wmc-slide-editor-styles';
    if (document.getElementById(styleId)) return;

    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
        /* 避免外層 popup-body 與 popup-custom-content 產生多餘滾動條與內距縫隙 */
        .popup-window:has(.sem-container) .popup-body {
            overflow: hidden !important;
            padding: 0 !important;
            gap: 0 !important;
        }

        .popup-window:has(.sem-container) .popup-custom-content {
            padding: 0 !important;
            border: none !important;
            background: transparent !important;
            overflow: hidden !important;
            height: 100% !important;
            display: flex !important;
            flex-direction: column !important;
            min-height: 0 !important;
        }

        .sem-container {
            display: flex;
            flex-direction: row;
            height: 100%;
            min-height: 0;
            width: 100%;
            box-sizing: border-box;
            color: var(--popup-text-main, #e2e8f0);
            font-family: "Plus Jakarta Sans", "Noto Sans TC", sans-serif;
            font-size: 14px;
            user-select: none;
            -webkit-user-select: none;
            position: relative;
            overflow: hidden;
        }

        /* 左側固定預覽窗容器 (不隨右側設定區滾動) */
        .sem-preview-sticky {
            flex: 0 0 320px;
            width: 320px;
            height: 100%;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            background: var(--popup-content-bg, #11141c);
            border-right: 1px solid var(--popup-border, rgba(255, 255, 255, 0.12));
            padding: 16px;
            margin: 0;
            position: relative;
            z-index: 10;
            box-sizing: border-box;
        }

        .sem-preview-canvas {
            display: block;
            width: 270px;
            height: 270px;
            border-radius: 50%;
            background: #000;
            box-shadow: var(--ui-shadow-floating, 0 4px 20px rgba(0, 0, 0, 0.65));
        }

        /* 右側獨立可滾動設定內容區 */
        .sem-scroll-body {
            flex: 1 1 auto;
            min-width: 0;
            min-height: 0;
            height: 100%;
            overflow-y: auto;
            overflow-x: hidden;
            -webkit-overflow-scrolling: touch;
            display: flex;
            flex-direction: column;
            gap: 12px;
            padding: 14px 16px 18px 16px;
            box-sizing: border-box;
        }

        @media (max-width: 720px) {
            .sem-container {
                flex-direction: column;
            }

            .sem-preview-sticky {
                flex: 0 0 auto;
                width: 100%;
                height: auto;
                border-right: none;
                border-bottom: 1px solid var(--popup-border, rgba(255, 255, 255, 0.12));
                padding: 8px 0 10px 0;
            }

            .sem-preview-canvas {
                width: 220px;
                height: 220px;
            }

            .sem-scroll-body {
                height: auto;
                padding: 12px 14px 16px 14px;
            }
        }

        /* 語法與區間導覽列 */
        .sem-chain-container {
            display: flex;
            flex-direction: column;
            gap: 8px;
            background: var(--popup-surface, rgba(255, 255, 255, 0.04));
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.08));
            border-radius: 10px;
            padding: 10px 14px;
        }

        .sem-chain-label {
            font-size: 12px;
            color: var(--popup-text-sub, #94a3b8);
            font-weight: 500;
            display: flex;
            align-items: center;
            justify-content: space-between;
        }

        .sem-chain-track {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
        }

        /* 分支管理列 (比照 Touch 編輯器排版) */
        .sem-branch-container {
            display: flex;
            flex-direction: column;
            gap: 10px;
            background: var(--popup-surface, rgba(255, 255, 255, 0.04));
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.08));
            border-radius: 10px;
            padding: 12px;
        }

        .sem-branch-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
        }

        .sem-branch-title {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 13px;
            font-weight: 600;
            color: var(--popup-title-color, #f1f5f9);
        }

        .sem-branch-count-badge {
            font-size: 11px;
            background: var(--popup-surface-hover, rgba(255, 255, 255, 0.1));
            color: var(--popup-text-sub, #cbd5e1);
            padding: 2px 6px;
            border-radius: 4px;
            font-weight: 600;
        }

        /* 膠囊新增按鈕 */
        .sem-btn-add {
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.25));
            background: var(--popup-button-bg, rgba(255, 255, 255, 0.05));
            color: var(--popup-title-color, #f1f5f9);
            padding: 5px 12px;
            border-radius: 20px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 4px;
            transition: all 0.15s ease;
        }

        .sem-btn-add:hover:not(:disabled) {
            background: var(--popup-button-hover-bg, rgba(255, 255, 255, 0.15));
            border-color: var(--popup-button-hover-border, #ffffff);
            color: var(--popup-title-color, #ffffff);
        }

        .sem-btn-add:disabled {
            opacity: 0.35;
            cursor: not-allowed;
            border-color: var(--popup-border, rgba(255, 255, 255, 0.1));
        }

        /* 分支列表 (膠囊型排版) */
        .sem-branch-tab-track {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
        }

        .sem-branch-chip {
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.16));
            background: var(--popup-button-bg, rgba(255, 255, 255, 0.06));
            color: var(--popup-text-main, #e2e8f0);
            padding: 6px 12px;
            border-radius: 20px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 6px;
            transition: all 0.15s ease;
            box-sizing: border-box;
            font-family: monospace, sans-serif;
            box-shadow: none !important;
        }

        .sem-branch-chip:hover {
            background: var(--popup-button-hover-bg, rgba(255, 255, 255, 0.12));
            border-color: var(--popup-button-hover-border, rgba(255, 255, 255, 0.3));
            color: var(--popup-title-color, #ffffff);
        }

        .sem-branch-chip.active {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            border-color: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            box-shadow: none !important;
        }

        .sem-chip-del-btn {
            background: transparent;
            border: none;
            color: var(--popup-text-sub, #94a3b8);
            padding: 0;
            font-size: 13px;
            cursor: pointer;
            line-height: 1;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 50%;
            width: 16px;
            height: 16px;
            transition: color 0.12s ease, background 0.12s ease;
        }

        .sem-branch-chip.active .sem-chip-del-btn,
        .sem-segment-chip.active .sem-chip-del-btn {
            color: var(--accent-contrast-text, #ffffff);
            opacity: 0.78;
        }

        .sem-chip-del-btn:hover {
            color: var(--popup-title-color, #ffffff) !important;
            background: var(--ui-hover-strong-bg, rgba(0, 0, 0, 0.35));
        }

        .sem-branch-chip.active .sem-chip-del-btn:hover,
        .sem-segment-chip.active .sem-chip-del-btn:hover {
            color: var(--accent-contrast-text, #ffffff) !important;
            opacity: 1;
            background: color-mix(in srgb, var(--accent-contrast-text, #ffffff) 18%, transparent);
        }

        .sem-head-node {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 30px;
            height: 30px;
            padding: 0 10px;
            background: var(--popup-surface-hover, rgba(255, 255, 255, 0.06));
            border: 1px solid var(--popup-border-light, rgba(255, 255, 255, 0.16));
            border-radius: 20px;
            color: var(--popup-title-color, #f8fafc);
            font-size: 13px;
            font-weight: 700;
            font-family: monospace, sans-serif;
            box-sizing: border-box;
        }

        /* 區間膠囊晶片 (完全比照分支膠囊排版) */
        .sem-segment-chip {
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.16));
            background: var(--popup-button-bg, rgba(255, 255, 255, 0.06));
            color: var(--popup-text-main, #e2e8f0);
            padding: 6px 12px;
            border-radius: 20px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 6px;
            transition: all 0.15s ease;
            box-sizing: border-box;
            font-family: monospace, sans-serif;
            box-shadow: none !important;
        }

        .sem-segment-chip:hover {
            background: var(--popup-button-hover-bg, rgba(255, 255, 255, 0.12));
            color: var(--popup-title-color, #ffffff);
            border-color: var(--popup-button-hover-border, rgba(255, 255, 255, 0.3));
        }

        .sem-segment-chip.active {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            border-color: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            box-shadow: none !important;
        }

        /* 區間操作條 */
        .sem-actions-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-top: 2px;
        }

        .sem-status-indicator {
            font-size: 13px;
            color: var(--popup-text-main, #cbd5e1);
            font-weight: 500;
        }

        .sem-seg-btn-group {
            display: flex;
            gap: 8px;
        }

        .sem-icon-btn {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            background: var(--popup-button-bg, rgba(255, 255, 255, 0.06));
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.16));
            color: var(--popup-text-main, #e2e8f0);
            padding: 5px 12px;
            border-radius: 16px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.15s ease;
        }

        .sem-icon-btn:hover:not(:disabled) {
            background: var(--popup-button-hover-bg, rgba(255, 255, 255, 0.14));
            color: var(--popup-title-color, #ffffff);
            border-color: var(--popup-button-hover-border, #ffffff);
        }

        .sem-icon-btn:disabled {
            opacity: 0.35;
            cursor: not-allowed;
        }

        /* 卡片分組 */
        .sem-card {
            background: var(--popup-surface, rgba(255, 255, 255, 0.04));
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.08));
            border-radius: 10px;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 10px;
            box-sizing: border-box;
        }

        .sem-card-title {
            font-size: 13px;
            font-weight: 600;
            color: var(--popup-title-color, #f1f5f9);
            display: flex;
            align-items: center;
            justify-content: space-between;
        }

        /* 軌跡形狀按鈕網格 */
        .sem-pattern-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));
            gap: 8px;
        }

        .sem-pattern-btn {
            height: 44px;
            background: var(--popup-button-bg, rgba(255, 255, 255, 0.05));
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.12));
            border-radius: 8px;
            padding: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: all 0.15s ease;
            color: var(--popup-text-main, #cbd5e1);
            font-size: 18px;
            font-weight: 700;
            font-family: monospace, sans-serif;
            box-shadow: none !important;
        }

        .sem-pattern-btn:hover {
            background: var(--popup-button-hover-bg, rgba(255, 255, 255, 0.12));
            border-color: var(--popup-button-hover-border, rgba(255, 255, 255, 0.3));
            color: var(--popup-title-color, #ffffff);
        }

        .sem-pattern-btn.active {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            border-color: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            box-shadow: none !important;
        }

        .sem-pattern-btn:disabled {
            opacity: 0.3 !important;
            background: var(--popup-surface, rgba(255, 255, 255, 0.02)) !important;
            border-color: var(--popup-border, rgba(255, 255, 255, 0.04)) !important;
            color: var(--popup-text-muted, #64748b) !important;
            cursor: not-allowed !important;
            pointer-events: none;
        }

        /* 鍵位按鈕群組 (1 到 8 號鍵) */
        .sem-key-row {
            display: grid;
            grid-template-columns: repeat(8, 1fr);
            gap: 6px;
        }

        .sem-key-btn {
            height: 40px;
            border-radius: 6px;
            background: var(--popup-button-bg, rgba(255, 255, 255, 0.05));
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.12));
            color: var(--popup-title-color, #f1f5f9);
            font-size: 15px;
            font-weight: 700;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: all 0.15s ease;
            box-shadow: none !important;
        }

        .sem-key-btn:hover:not(:disabled) {
            background: var(--popup-button-hover-bg, rgba(255, 255, 255, 0.14));
            border-color: var(--popup-button-hover-border, rgba(255, 255, 255, 0.3));
            color: var(--popup-title-color, #ffffff);
        }

        .sem-key-btn.active {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            border-color: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            box-shadow: none !important;
        }

        .sem-key-btn:disabled {
            opacity: 0.25 !important;
            background: var(--popup-surface, rgba(255, 255, 255, 0.02)) !important;
            border-color: var(--popup-border, rgba(255, 255, 255, 0.04)) !important;
            color: var(--popup-text-muted, #64748b) !important;
            cursor: not-allowed !important;
            pointer-events: none;
        }

        /* 時長設定卡片 */
        .sem-dur-card {
            background: var(--popup-surface, rgba(255, 255, 255, 0.04));
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.08));
            border-radius: 10px;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 10px;
            box-sizing: border-box;
        }

        .sem-dur-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 13px;
            font-weight: 600;
            color: var(--popup-title-color, #f1f5f9);
        }

        .sem-dur-title {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 13px;
            font-weight: 600;
            color: var(--popup-title-color, #f1f5f9);
        }

        .sem-dur-tab-row {
            display: flex;
            gap: 4px;
            background: var(--popup-content-bg, rgba(0, 0, 0, 0.35));
            padding: 3px;
            border-radius: 6px;
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.08));
            width: fit-content;
        }

        .sem-dur-tab-btn {
            border: none;
            background: transparent;
            color: var(--popup-text-sub, #94a3b8);
            padding: 5px 12px;
            border-radius: 4px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.15s ease;
            user-select: none;
            -webkit-user-select: none;
            outline: none;
            white-space: nowrap;
        }

        .sem-dur-tab-btn:hover:not(.active) {
            background: var(--popup-surface-hover, rgba(255, 255, 255, 0.08));
            color: var(--popup-title-color, #ffffff);
        }

        .sem-dur-tab-btn.active {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            box-shadow: none !important;
        }

        .sem-dur-row {
            display: flex;
            align-items: center;
            gap: 10px;
            flex-wrap: wrap;
        }

        .sem-dur-field {
            display: flex;
            align-items: center;
            gap: 6px;
        }

        .sem-dur-label {
            font-size: 12px;
            color: var(--popup-text-sub, #94a3b8);
            white-space: nowrap;
        }

        .sem-dur-input {
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.14));
            background: var(--popup-background, rgba(0, 0, 0, 0.45));
            border-radius: 6px;
            color: var(--popup-title-color, #ffffff);
            padding: 6px 8px;
            font-size: 13px;
            font-family: inherit;
            text-align: center;
            outline: none;
            box-sizing: border-box;
            transition: border-color 0.15s ease;
        }

        .sem-dur-input:focus {
            border-color: var(--popup-accent, var(--accent-color, #4499ee));
        }

        .sem-dur-input::placeholder {
            color: var(--popup-text-muted, #64748b);
            font-size: 11px;
        }

        .sem-dur-checkbox-wrapper {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            cursor: pointer;
            user-select: none;
            -webkit-user-select: none;
            position: relative;
        }

        .sem-dur-checkbox {
            appearance: auto;
            -webkit-appearance: checkbox;
            width: 16px !important;
            height: 16px !important;
            accent-color: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            cursor: pointer !important;
            margin: 0 !important;
            flex-shrink: 0 !important;
        }

        .sem-dur-checkbox-label {
            cursor: pointer;
            font-size: 13px;
            color: var(--popup-text-main, #cbd5e1);
            user-select: none;
            -webkit-user-select: none;
            line-height: 1;
        }

        /* Material Design 分段按鈕群組 */
        .sem-segmented-btn-group {
            display: inline-flex;
            gap: 4px;
            background: var(--popup-content-bg, rgba(0, 0, 0, 0.35));
            padding: 3px;
            border-radius: 6px;
            border: 1px solid var(--popup-border, rgba(255, 255, 255, 0.08));
            box-sizing: border-box;
            width: fit-content;
        }

        .sem-segmented-btn {
            border: none;
            background: transparent;
            color: var(--popup-text-sub, #94a3b8);
            padding: 6px 14px;
            border-radius: 4px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.15s ease;
            user-select: none;
            -webkit-user-select: none;
            outline: none;
            white-space: nowrap;
        }

        .sem-segmented-btn:hover:not(.active) {
            background: var(--popup-surface-hover, rgba(255, 255, 255, 0.08));
            color: var(--popup-title-color, #ffffff);
        }

        .sem-segmented-btn.active {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            box-shadow: none !important;
        }

        .sem-segmented-btn.active.break {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            font-weight: 700;
        }

        .sem-segmented-btn.active.mine {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            font-weight: 700;
        }

        /* EX 切換按鈕 */
        .sem-toggle-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            border: 1px solid var(--popup-button-border, rgba(255, 255, 255, 0.14));
            background: var(--popup-button-bg, rgba(255, 255, 255, 0.05));
            color: var(--popup-text-sub, #94a3b8);
            padding: 5px 14px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.15s ease;
            user-select: none;
            -webkit-user-select: none;
            outline: none;
            box-shadow: none !important;
        }

        .sem-toggle-btn:hover:not(.active) {
            background: var(--popup-button-hover-bg, rgba(255, 255, 255, 0.1));
            color: var(--popup-title-color, #ffffff);
            border-color: var(--popup-button-hover-border, rgba(255, 255, 255, 0.3));
        }

        .sem-toggle-btn.active {
            background: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            border-color: var(--popup-accent, var(--accent-color, #4499ee)) !important;
            color: var(--accent-contrast-text, #ffffff) !important;
            box-shadow: none !important;
        }

        /* 分支膠囊中的效果標記 */
        .sem-branch-effect-badge {
            font-size: 10px;
            font-weight: 700;
            padding: 1px 4px;
            border-radius: 3px;
            margin-left: 2px;
            line-height: 1.1;
            vertical-align: middle;
            border: 1px solid var(--popup-border-light, rgba(255, 255, 255, 0.25));
            background: var(--popup-surface-hover, rgba(255, 255, 255, 0.1));
            color: var(--popup-text-main, #cbd5e1);
        }

        .sem-branch-chip.active .sem-branch-effect-badge {
            border-color: color-mix(in srgb, var(--accent-contrast-text, #ffffff) 45%, transparent);
            background: color-mix(in srgb, var(--accent-contrast-text, #ffffff) 16%, transparent);
            color: var(--accent-contrast-text, #ffffff);
        }
    `;
    document.head.appendChild(style);
}

/**
 * 開啟滑星軌跡編輯視窗
 * @param {Object} options
 * @param {Object} options.note 音符物件
 * @param {string} options.rawPart 音符文字 (如 1>2-3<4[4:1])
 * @param {number} [options.initialBranchIndex=0] 初始選取的分支索引
 * @param {Object} [options.renderer] 主渲染器實例
 * @param {Object} [options.settings] 全域設定
 * @param {Object} [options.images] 貼圖資源
 * @param {Function} options.onApply 套用回呼 (newSlideString) => void
 */
export function openSlideEditorModal({ note, rawPart = '', initialBranchIndex = 0, renderer, settings = {}, images, onApply }) {
    ensureSlideEditorStyles();

    const initialLane = note?.pos || 1;
    const slideData = parseSlideString(rawPart, initialLane);
    let activeBranchIndex = Math.max(0, Math.min(slideData.branches.length - 1, Number(initialBranchIndex) || 0)); // 當前正在編輯的分支索引
    let activeSegIndex = 0;    // 當前正在編輯的區間索引

    const container = document.createElement('div');
    container.className = 'sem-container';

    // 建立左側固定的預覽畫布
    const previewSticky = document.createElement('div');
    previewSticky.className = 'sem-preview-sticky';
    previewSticky.innerHTML = `<canvas class="sem-preview-canvas" id="sem-preview-canvas" width="540" height="540"></canvas>`;
    container.appendChild(previewSticky);

    const scrollBody = document.createElement('div');
    scrollBody.className = 'sem-scroll-body';
    container.appendChild(scrollBody);

    let modalInstance = null;
    let previewRenderer = null;

    /**
     * 初始化主渲染器實例供預覽窗專用
     */
    function initPreviewRenderer() {
        const previewCanvas = container.querySelector('#sem-preview-canvas');
        if (!previewCanvas) return;

        const effectiveSettings = {
            ...(renderer?.settings || settings || {}),
            showJudge: false,
            showCriticalPerfect: false
        };
        const effectiveImages = renderer?.images || images;

        previewRenderer = new SimaiRenderer(previewCanvas, effectiveSettings);
        if (effectiveImages) {
            previewRenderer.setImages(effectiveImages);
        }

        const dpr = window.devicePixelRatio || 1;
        const size = Math.round(previewCanvas.clientWidth) || 270;
        previewRenderer.resize(size, size, dpr, true);
    }

    /**
     * 呼叫主渲染器繪製當前滑星預覽畫面 (包含所有分支與星星頭)
     */
    function updateRendererPreview() {
        if (!previewRenderer) return;

        const previewCanvas = container.querySelector('#sem-preview-canvas');
        if (previewCanvas) {
            const dpr = window.devicePixelRatio || 1;
            const size = Math.round(previewCanvas.clientWidth) || 270;
            previewRenderer.resize(size, size, dpr, true);
        }

        // 確保解碼時每個分支都有有效時長以利 simaiDecode 正確解碼
        const branchesWithDur = slideData.branches.map(b => ({
            ...b,
            duration: b.duration ? b.duration : '[4:1]'
        }));
        const fullSimai = buildSlideString({ ...slideData, branches: branchesWithDur });
        let decoded = null;

        try {
            decoded = simaiDecode(`(120){4}${fullSimai},`, 0);
        } catch (e) {
            console.warn('Decode slide error:', e);
        }

        const slideNotes = decoded?.notes?.filter(n => n.type === 'slide') || [];
        const headNotes = decoded?.notes?.filter(n => n.type === 'tap' || n.type === 'hold' || n.isStar) || [];

        // 呼叫主渲染器 drawFrame 繪製完整真實 maimai 機台畫面
        previewRenderer.drawFrame({
            globalTime: -0.001,
            buckets: {
                slide: slideNotes,
                tapnhold: headNotes,
                touch: []
            },
            dt: 0,
            showSensor: true,
            showSensorText: true,
            playCombo: 0,
            playScore: 0,
            isPlaying: false
        });
    }

    /**
     * 重新渲染可滾動內容區與預覽
     */
    function renderUI() {
        if (!slideData.branches || slideData.branches.length === 0) {
            slideData.branches = [{
                segments: [{ type: '-', mid: undefined, end: findLegalEnd(slideData.head, '-', ((slideData.head + 3) % 8) + 1) }],
                duration: '[4:1]',
                effect: 'none'
            }];
        }

        if (activeBranchIndex >= slideData.branches.length) {
            activeBranchIndex = Math.max(0, slideData.branches.length - 1);
        }

        const currentBranch = slideData.branches[activeBranchIndex];
        const branchCount = slideData.branches.length;

        if (activeSegIndex >= currentBranch.segments.length) {
            activeSegIndex = Math.max(0, currentBranch.segments.length - 1);
        }

        const currentSeg = currentBranch.segments[activeSegIndex];
        const segCount = currentBranch.segments.length;
        const lastSeg = currentBranch.segments[segCount - 1];
        const isAddDisabled = (lastSeg?.type === 'w');

        // 計算當前段落的起點 (第 0 段為起點鍵位，後續為前一段終點)
        const segStart = activeSegIndex === 0 ? slideData.head : currentBranch.segments[activeSegIndex - 1].end;

        // 若當前段落為 V 字形狀且中繼點不合法，自動校正
        if (currentSeg.type === 'V' && !isLegalVMid(segStart, currentSeg.mid)) {
            currentSeg.mid = getLegalVMid(segStart, currentSeg.mid);
            if (!isSlideLegal(segStart, currentSeg.end, 'V', currentSeg.mid)) {
                currentSeg.end = findLegalEnd(segStart, 'V', currentSeg.end, currentSeg.mid);
            }
        }

        const currentDurState = currentBranch.durState || (currentBranch.durState = parseSlideDuration(currentBranch.duration));

        scrollBody.innerHTML = `
            <!-- 最頂部：起點音符設定卡片 (Head Note Settings Card) -->
            <div class="sem-card">
                <div class="sem-card-title">
                    <span>${t('slideEditorModal.headSettings')}</span>
                </div>
                <div class="sem-key-row">
                    ${[1, 2, 3, 4, 5, 6, 7, 8].map(k => {
                        const isHeadActive = (slideData.head === k);
                        return `
                            <button type="button" class="sem-key-btn ${isHeadActive ? 'active' : ''}" data-head-key="${k}">
                                ${k}
                            </button>
                        `;
                    }).join('')}
                </div>
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 4px;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 12px; color: var(--popup-text-sub, #94a3b8); font-weight: 500;">${t('slideEditorModal.headEffect')}:</span>
                        <div class="sem-segmented-btn-group">
                            <button type="button" class="sem-segmented-btn ${slideData.headEffect === 'none' ? 'active' : ''}" data-head-effect="none">
                                ${t('slideEditorModal.effectNone')}
                            </button>
                            <button type="button" class="sem-segmented-btn break ${slideData.headEffect === 'break' ? 'active' : ''}" data-head-effect="break">
                                ${t('slideEditorModal.effectBreak')}
                            </button>
                            <button type="button" class="sem-segmented-btn mine ${slideData.headEffect === 'mine' ? 'active' : ''}" data-head-effect="mine">
                                ${t('slideEditorModal.effectMine')}
                            </button>
                        </div>
                    </div>
                    <div>
                        <button type="button" class="sem-toggle-btn ${slideData.headIsEx ? 'active' : ''}" id="sem-head-ex-btn">
                            <span>${t('slideEditorModal.headEx')}</span>
                        </button>
                    </div>
                </div>
            </div>

            <!-- 分支管理卡片 (比照 Touch 編輯器排版) -->
            <div class="sem-card">
                <div class="sem-card-title">
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <span>${t('slideEditorModal.branchTitle')}</span>
                        <span class="sem-branch-count-badge">${t('slideEditorModal.branchCount', { count: branchCount })}</span>
                    </div>
                    <button type="button" class="sem-btn-add" id="sem-add-branch">
                        <span>＋ ${t('slideEditorModal.addBranch')}</span>
                    </button>
                </div>
                <div class="sem-branch-tab-track">
                    ${slideData.branches.map((b, bIdx) => {
                        const isBActive = (bIdx === activeBranchIndex);
                        const bEffStr = b.effect === 'break' ? 'b' : (b.effect === 'mine' ? 'm' : '');
                        const bSummary = b.segments.map(s => s.type === 'V' ? `V${s.mid ?? ''}${s.end}` : `${s.type}${s.end}`).join('') + bEffStr + (b.duration || '');
                        const effectBadge = b.effect === 'break'
                            ? `<span class="sem-branch-effect-badge break">BK</span>`
                            : (b.effect === 'mine' ? `<span class="sem-branch-effect-badge mine">MINE</span>` : '');
                        return `
                            <div class="sem-branch-chip ${isBActive ? 'active' : ''}" data-branch-index="${bIdx}" title="${bSummary}">
                                <span class="sem-branch-chip-text">${bSummary}</span>
                                ${effectBadge}
                                ${branchCount > 1 ? `<button type="button" class="sem-chip-del-btn" data-del-branch="${bIdx}" title="${t('slideEditorModal.delBranch')}">✕</button>` : ''}
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>

            <!-- 軌跡鏈卡片 (排版完全比照滑線分支) -->
            <div class="sem-card">
                <div class="sem-card-title">
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <span>${t('slideEditorModal.trackChain')}</span>
                        <span class="sem-branch-count-badge">${t('slideEditorModal.segCount', { count: segCount })}</span>
                    </div>
                    <button type="button" class="sem-btn-add" id="sem-add-seg" ${isAddDisabled ? 'disabled' : ''} title="${isAddDisabled ? t('slideEditorModal.cannotAddAfterW') : t('slideEditorModal.addSeg')}">
                        <span>＋ ${t('slideEditorModal.addSeg')}</span>
                    </button>
                </div>
                <div class="sem-chain-track">
                    <div class="sem-head-node" title="${t('slideEditorModal.headNode')}">${slideData.head}</div>
                    ${currentBranch.segments.map((seg, idx) => {
                        const isActive = (idx === activeSegIndex);
                        const label = seg.type === 'V'
                            ? `${seg.type}${seg.mid ?? ''}${seg.end}`
                            : `${seg.type} ${seg.end}`;
                        return `
                            <div class="sem-segment-chip ${isActive ? 'active' : ''}" data-seg-index="${idx}">
                                <span>${label}</span>
                                ${segCount > 1 ? `<button type="button" class="sem-chip-del-btn" data-del-seg="${idx}" title="${t('slideEditorModal.delSeg')}">✕</button>` : ''}
                            </div>
                        `;
                    }).join('')}
                </div>
            </div>

            <!-- 當前分支效果卡片 (Branch Effect Card) -->
            <div class="sem-card">
                <div class="sem-card-title">
                    <span>${t('slideEditorModal.branchEffect')}</span>
                </div>
                <div class="sem-segmented-btn-group">
                    <button type="button" class="sem-segmented-btn ${currentBranch.effect === 'none' ? 'active' : ''}" data-branch-effect="none">
                        ${t('slideEditorModal.effectNone')}
                    </button>
                    <button type="button" class="sem-segmented-btn break ${currentBranch.effect === 'break' ? 'active' : ''}" data-branch-effect="break">
                        ${t('slideEditorModal.effectBreak')}
                    </button>
                    <button type="button" class="sem-segmented-btn mine ${currentBranch.effect === 'mine' ? 'active' : ''}" data-branch-effect="mine">
                        ${t('slideEditorModal.effectMine')}
                    </button>
                </div>
            </div>

            <!-- 軌跡形狀選擇器 (純 simai 連接符) -->
            <div class="sem-card">
                <div class="sem-card-title">
                    <span>${t('slideEditorModal.shapeSelect')}</span>
                </div>
                <div class="sem-pattern-grid">
                    ${SLIDE_PATTERNS.map(pat => {
                        const isSelected = (currentSeg.type === pat);
                        const isPatternDisabled = (pat === 'w' && segCount > 1);
                        const patTitle = isPatternDisabled ? t('slideEditorModal.wCannotChain') : pat;
                        return `
                            <button type="button" class="sem-pattern-btn ${isSelected ? 'active' : ''}" data-pattern="${pat}" ${isPatternDisabled ? 'disabled' : ''} title="${patTitle}">
                                <span>${pat}</span>
                            </button>
                        `;
                    }).join('')}
                </div>
            </div>

            <!-- 若為 V 字形狀，額外顯示中繼點選擇 -->
            ${currentSeg.type === 'V' ? `
                <div class="sem-card">
                    <div class="sem-card-title">
                        <span>${t('slideEditorModal.midKey')}</span>
                        <span style="font-size: 11px; color: var(--popup-text-sub, #94a3b8);">${t('slideEditorModal.midKeyHint')}</span>
                    </div>
                    <div class="sem-key-row">
                        ${[1, 2, 3, 4, 5, 6, 7, 8].map(k => {
                            const isMidActive = (currentSeg.mid === k);
                            const isLegalMid = isLegalVMid(segStart, k);
                            return `
                                <button type="button" class="sem-key-btn ${isMidActive ? 'active' : ''}" 
                                    data-mid-key="${k}" ${!isLegalMid ? 'disabled' : ''}>
                                    ${k}
                                </button>
                            `;
                        }).join('')}
                    </div>
                </div>
            ` : ''}

            <!-- 目標鍵位選擇器 (1-8 鍵) -->
            <div class="sem-card">
                <div class="sem-card-title">
                    <span>${t('slideEditorModal.endKey')}</span>
                    <span style="font-size: 11px; color: var(--popup-text-sub, #94a3b8);">${t('slideEditorModal.endKeyHint')}</span>
                </div>
                <div class="sem-key-row">
                    ${[1, 2, 3, 4, 5, 6, 7, 8].map(k => {
                        const isEndActive = (currentSeg.end === k);
                        const isLegal = isSlideLegal(segStart, k, currentSeg.type, currentSeg.mid);
                        return `
                            <button type="button" class="sem-key-btn ${isEndActive ? 'active' : ''}" 
                                data-end-key="${k}" ${!isLegal ? 'disabled' : ''}>
                                    ${k}
                            </button>
                        `;
                    }).join('')}
                </div>
            </div>

            <!-- 當前分支時長設定：等候時間卡片 (無圖示 Material Design 風格) -->
            <div class="sem-dur-card">
                <div class="sem-dur-header">
                    <div class="sem-dur-title">
                        <span>${t('noteDurationModal.waitTime')}</span>
                    </div>
                    <div class="sem-dur-checkbox-wrapper">
                        <input type="checkbox" id="sem-slide-custom-wait" class="sem-dur-checkbox" ${currentDurState.useCustomWait ? 'checked' : ''}>
                        <label for="sem-slide-custom-wait" class="sem-dur-checkbox-label">${t('noteDurationModal.customWait')}</label>
                    </div>
                </div>

                <div id="sem-wait-content" style="display: ${currentDurState.useCustomWait ? 'flex' : 'none'}; flex-direction: column; gap: 10px; margin-top: 4px;">
                    <div class="sem-dur-row">
                        <div class="sem-dur-field">
                            <span class="sem-dur-label">${t('noteDurationModal.waitSeconds')}</span>
                            <input type="number" class="sem-dur-input" id="sem-slide-wait-sec" value="${currentDurState.waitSec}" step="0.1" min="0.01" style="width: 80px;">
                            <span>${t('noteDurationModal.secondsUnit')}</span>
                        </div>
                    </div>
                </div>
            </div>

            <!-- 當前分支時長設定：劃動時長卡片 (無圖示 Material Design 風格) -->
            <div class="sem-dur-card">
                <div class="sem-dur-header">
                    <div class="sem-dur-title">
                        <span>${t('noteDurationModal.slideDuration')}</span>
                    </div>
                    <div class="sem-dur-tab-row">
                        <button type="button" class="sem-dur-tab-btn ${currentDurState.slideTracingMode === 'beat' ? 'active' : ''}" data-action="set-slide-tracing-beat">${t('noteDurationModal.modeBeat')}</button>
                        <button type="button" class="sem-dur-tab-btn ${currentDurState.slideTracingMode === 'seconds' ? 'active' : ''}" data-action="set-slide-tracing-seconds">${t('noteDurationModal.modeSeconds')}</button>
                    </div>
                </div>

                ${currentDurState.slideTracingMode === 'beat' ? `
                    <div class="sem-dur-row">
                        <div class="sem-dur-field">
                            <input type="number" class="sem-dur-input" id="sem-dur-time" value="${currentDurState.time}" min="1" max="128" style="width: 60px;">
                            <span class="sem-dur-label">${t('noteDurationModal.divisionTimes')}</span>
                            <input type="number" class="sem-dur-input" id="sem-dur-beat" value="${currentDurState.beat}" min="1" max="512" style="width: 60px;">
                            <span class="sem-dur-label">${t('noteDurationModal.beatCount')}</span>
                        </div>
                        <div class="sem-dur-field" id="sem-slide-tracing-bpm-field" style="margin-left: auto;">
                            <span class="sem-dur-label">${t('noteDurationModal.specifyBpm')}</span>
                            <input type="number" class="sem-dur-input" id="sem-slide-tracing-bpm" value="${currentDurState.slideBpm}" placeholder="${t('common.optional')}" step="0.1" style="width: 80px;">
                        </div>
                    </div>
                ` : `
                    <div class="sem-dur-row">
                        <div class="sem-dur-field">
                            <span class="sem-dur-label">${t('noteDurationModal.slideSeconds')}</span>
                            <input type="number" class="sem-dur-input" id="sem-slide-seconds" value="${currentDurState.slideSeconds}" step="0.05" min="0.01" style="width: 90px;">
                            <span>${t('noteDurationModal.secondsUnit')}</span>
                        </div>
                        <div class="sem-dur-field" style="margin-left: auto;">
                            <span class="sem-dur-label">${t('noteDurationModal.specifyBpm')}</span>
                            <input type="number" class="sem-dur-input" id="sem-slide-tracing-bpm" value="${currentDurState.slideBpm}" placeholder="${t('common.optional')}" step="0.1" style="width: 80px;">
                        </div>
                    </div>
                `}
            </div>
        `;

        bindEvents();
        updateRendererPreview();
    }

    /**
     * 綁定互動事件
     */
    function bindEvents() {
        const currentBranch = slideData.branches[activeBranchIndex];
        const currentDurState = currentBranch.durState || (currentBranch.durState = parseSlideDuration(currentBranch.duration));

        // 時長同步更新函式
        function syncBranchDuration() {
            currentBranch.duration = buildSlideDurationString(currentDurState);
            // 更新分支晶片文字與提示
            const chipBtn = scrollBody.querySelector(`.sem-branch-chip[data-branch-index="${activeBranchIndex}"]`);
            if (chipBtn) {
                const bEffStr = currentBranch.effect === 'break' ? 'b' : (currentBranch.effect === 'mine' ? 'm' : '');
                const bSummary = currentBranch.segments.map(s => s.type === 'V' ? `V${s.mid ?? ''}${s.end}` : `${s.type}${s.end}`).join('') + bEffStr + (currentBranch.duration || '');
                chipBtn.title = bSummary;
                const chipText = chipBtn.querySelector('.sem-branch-chip-text');
                if (chipText) chipText.textContent = bSummary;
            }
            updateRendererPreview();
        }

        // 選擇起點鍵位 (1-8 鍵)
        scrollBody.querySelectorAll('[data-head-key]').forEach(btn => {
            btn.addEventListener('click', () => {
                const newHead = parseInt(btn.dataset.headKey, 10);
                if (slideData.head === newHead) return;
                slideData.head = newHead;
                // 自動校正所有分支第 0 段的合法性
                slideData.branches.forEach(b => {
                    if (b.segments && b.segments.length > 0) {
                        const s0 = b.segments[0];
                        if (s0.type === 'V' && !isLegalVMid(newHead, s0.mid)) {
                            s0.mid = getLegalVMid(newHead, s0.mid);
                        }
                        if (!isSlideLegal(newHead, s0.end, s0.type, s0.mid)) {
                            s0.end = findLegalEnd(newHead, s0.type, s0.end, s0.mid);
                        }
                    }
                });
                renderUI();
            });
        });

        // 選擇起點效果 (一般 / Break / 地雷)
        scrollBody.querySelectorAll('[data-head-effect]').forEach(btn => {
            btn.addEventListener('click', () => {
                slideData.headEffect = btn.dataset.headEffect;
                renderUI();
            });
        });

        // 切換起點 EX 音符
        const headExBtn = scrollBody.querySelector('#sem-head-ex-btn');
        if (headExBtn) {
            headExBtn.addEventListener('click', () => {
                slideData.headIsEx = !slideData.headIsEx;
                renderUI();
            });
        }

        // 選擇當前分支效果 (一般 / Break / 地雷)
        scrollBody.querySelectorAll('[data-branch-effect]').forEach(btn => {
            btn.addEventListener('click', () => {
                currentBranch.effect = btn.dataset.branchEffect;
                renderUI();
            });
        });

        // 切換編輯分支 (點擊分支膠囊)
        scrollBody.querySelectorAll('.sem-branch-chip').forEach(chip => {
            chip.addEventListener('click', (e) => {
                if (e.target.closest('.sem-chip-del-btn')) return;
                const bIdx = parseInt(chip.getAttribute('data-branch-index'), 10);
                if (!isNaN(bIdx) && bIdx !== activeBranchIndex) {
                    activeBranchIndex = bIdx;
                    activeSegIndex = 0;
                    renderUI();
                }
            });
        });

        // 刪除分支 (點擊分支膠囊上的 ✕ 按鈕)
        scrollBody.querySelectorAll('.sem-chip-del-btn[data-del-branch]').forEach(delBtn => {
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (slideData.branches.length <= 1) return;
                const delIdx = parseInt(delBtn.getAttribute('data-del-branch'), 10);
                if (!isNaN(delIdx)) {
                    slideData.branches.splice(delIdx, 1);
                    if (activeBranchIndex >= slideData.branches.length) {
                        activeBranchIndex = Math.max(0, slideData.branches.length - 1);
                    }
                    activeSegIndex = 0;
                    renderUI();
                }
            });
        });

        // 新增分支按鈕 (膠囊按鈕 ＋ 新增分支)
        const addBranchBtn = scrollBody.querySelector('#sem-add-branch');
        if (addBranchBtn) {
            addBranchBtn.addEventListener('click', () => {
                const newEnd = findLegalEnd(slideData.head, '-', ((slideData.head + 3) % 8) + 1);
                const defaultDurState = parseSlideDuration('[4:1]');
                const defaultDuration = buildSlideDurationString(defaultDurState);
                slideData.branches.push({
                    segments: [{
                        type: '-',
                        mid: undefined,
                        end: newEnd
                    }],
                    duration: defaultDuration,
                    durState: defaultDurState,
                    effect: 'none'
                });
                activeBranchIndex = slideData.branches.length - 1;
                activeSegIndex = 0;
                renderUI();
            });
        }

        // 自訂等候時間勾選
        const customWaitCheckbox = scrollBody.querySelector('#sem-slide-custom-wait');
        if (customWaitCheckbox) {
            customWaitCheckbox.addEventListener('change', () => {
                currentDurState.useCustomWait = customWaitCheckbox.checked;
                syncBranchDuration();
                renderUI();
            });
        }

        // 劃動時間模式按鈕 (節拍 / 秒數)
        scrollBody.querySelectorAll('[data-action^="set-slide-tracing-"]').forEach(btn => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.action.replace('set-slide-tracing-', '');
                currentDurState.slideTracingMode = mode;
                if (mode === 'seconds') {
                    // 秒數模式下必須具備等候延遲 dly，確保啟用等候秒數以符合 [dly##dur] 規範
                    currentDurState.useCustomWait = true;
                    if (!currentDurState.waitSec) currentDurState.waitSec = 1.0;
                    if (!currentDurState.slideSeconds) currentDurState.slideSeconds = 1.0;
                }
                syncBranchDuration();
                renderUI();
            });
        });

        // 等候秒數輸入
        const waitSecInput = scrollBody.querySelector('#sem-slide-wait-sec');
        if (waitSecInput) {
            const onWaitSec = () => {
                const val = parseFloat(waitSecInput.value);
                currentDurState.waitSec = !isNaN(val) && val > 0 ? val : 1.0;
                syncBranchDuration();
            };
            waitSecInput.addEventListener('input', onWaitSec);
            waitSecInput.addEventListener('change', onWaitSec);
        }

        // 拍數分母 (time)
        const timeInput = scrollBody.querySelector('#sem-dur-time');
        if (timeInput) {
            const onTime = () => {
                const val = parseInt(timeInput.value, 10);
                currentDurState.time = !isNaN(val) && val > 0 ? val : 4;
                syncBranchDuration();
            };
            timeInput.addEventListener('input', onTime);
            timeInput.addEventListener('change', onTime);
        }

        // 拍數分子 (beat)
        const beatInput = scrollBody.querySelector('#sem-dur-beat');
        if (beatInput) {
            const onBeat = () => {
                const val = parseInt(beatInput.value, 10);
                currentDurState.beat = !isNaN(val) && val > 0 ? val : 1;
                syncBranchDuration();
            };
            beatInput.addEventListener('input', onBeat);
            beatInput.addEventListener('change', onBeat);
        }

        // 劃動 BPM 輸入
        const slideBpmInput = scrollBody.querySelector('#sem-slide-tracing-bpm');
        if (slideBpmInput) {
            const onSlideBpm = () => {
                currentDurState.slideBpm = slideBpmInput.value.trim();
                syncBranchDuration();
            };
            slideBpmInput.addEventListener('input', onSlideBpm);
            slideBpmInput.addEventListener('change', onSlideBpm);
        }

        // 劃動秒數輸入
        const slideSecInput = scrollBody.querySelector('#sem-slide-seconds');
        if (slideSecInput) {
            const onSlideSec = () => {
                const val = parseFloat(slideSecInput.value);
                currentDurState.slideSeconds = !isNaN(val) && val > 0 ? val : 1.0;
                syncBranchDuration();
            };
            slideSecInput.addEventListener('input', onSlideSec);
            slideSecInput.addEventListener('change', onSlideSec);
        }

        // 切換編輯區間 (點擊區間膠囊)
        scrollBody.querySelectorAll('.sem-segment-chip').forEach(chip => {
            chip.addEventListener('click', (e) => {
                if (e.target.closest('.sem-chip-del-btn')) return;
                const sIdx = parseInt(chip.getAttribute('data-seg-index'), 10);
                if (!isNaN(sIdx) && sIdx !== activeSegIndex) {
                    activeSegIndex = sIdx;
                    renderUI();
                }
            });
        });

        // 刪除特定區間 (點擊區間膠囊上的 ✕ 按鈕)
        scrollBody.querySelectorAll('.sem-chip-del-btn[data-del-seg]').forEach(delBtn => {
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (currentBranch.segments.length <= 1) return;
                const delIdx = parseInt(delBtn.getAttribute('data-del-seg'), 10);
                if (!isNaN(delIdx)) {
                    currentBranch.segments.splice(delIdx, 1);
                    if (activeSegIndex >= currentBranch.segments.length) {
                        activeSegIndex = Math.max(0, currentBranch.segments.length - 1);
                    }
                    for (let i = 0; i < currentBranch.segments.length; i++) {
                        const sStart = i === 0 ? slideData.head : currentBranch.segments[i - 1].end;
                        const sSeg = currentBranch.segments[i];
                        if (sSeg.type === 'V' && !isLegalVMid(sStart, sSeg.mid)) {
                            sSeg.mid = getLegalVMid(sStart, sSeg.mid);
                        }
                        if (!isSlideLegal(sStart, sSeg.end, sSeg.type, sSeg.mid)) {
                            sSeg.end = findLegalEnd(sStart, sSeg.type, sSeg.end, sSeg.mid);
                        }
                    }
                    renderUI();
                }
            });
        });

        // 新增區間 (實線膠囊按鈕 ＋ 新增區間)
        const addBtn = scrollBody.querySelector('#sem-add-seg');
        if (addBtn) {
            addBtn.addEventListener('click', () => {
                const lastSeg = currentBranch.segments[currentBranch.segments.length - 1];
                if (lastSeg?.type === 'w') return;
                const newStart = lastSeg.end;
                const newType = '-';
                const newEnd = findLegalEnd(newStart, newType, ((newStart + 3) % 8) + 1);

                currentBranch.segments.push({
                    type: newType,
                    mid: undefined,
                    end: newEnd
                });

                activeSegIndex = currentBranch.segments.length - 1;
                renderUI();
            });
        }

        // 選擇軌跡形狀
        scrollBody.querySelectorAll('[data-pattern]').forEach(btn => {
            btn.addEventListener('click', () => {
                const newPattern = btn.dataset.pattern;
                if (newPattern === 'w' && currentBranch.segments.length > 1) return;
                const seg = currentBranch.segments[activeSegIndex];
                const segStart = activeSegIndex === 0 ? slideData.head : currentBranch.segments[activeSegIndex - 1].end;

                seg.type = newPattern;
                if (newPattern === 'V') {
                    if (!isLegalVMid(segStart, seg.mid)) {
                        seg.mid = getLegalVMid(segStart, seg.mid);
                    }
                } else {
                    seg.mid = undefined;
                }

                // 若當前終點對新形狀不合法，自動尋找最接近之合法終點
                if (!isSlideLegal(segStart, seg.end, newPattern, seg.mid)) {
                    seg.end = findLegalEnd(segStart, newPattern, seg.end, seg.mid);
                }

                renderUI();
            });
        });

        // 選擇中繼點 (V 字軌跡)
        scrollBody.querySelectorAll('[data-mid-key]').forEach(btn => {
            btn.addEventListener('click', () => {
                const midVal = parseInt(btn.dataset.midKey, 10);
                const seg = currentBranch.segments[activeSegIndex];
                const segStart = activeSegIndex === 0 ? slideData.head : currentBranch.segments[activeSegIndex - 1].end;

                if (!isLegalVMid(segStart, midVal)) return;

                seg.mid = midVal;
                if (!isSlideLegal(segStart, seg.end, 'V', seg.mid)) {
                    seg.end = findLegalEnd(segStart, 'V', seg.end, seg.mid);
                }
                renderUI();
            });
        });

        // 選擇終點鍵位
        scrollBody.querySelectorAll('[data-end-key]').forEach(btn => {
            btn.addEventListener('click', () => {
                const endVal = parseInt(btn.dataset.endKey, 10);
                const seg = currentBranch.segments[activeSegIndex];
                const segStart = activeSegIndex === 0 ? slideData.head : currentBranch.segments[activeSegIndex - 1].end;

                if (!isSlideLegal(segStart, endVal, seg.type, seg.mid)) {
                    return;
                }

                seg.end = endVal;

                // 若後面還有段落，檢查並修正後續段落的合法性
                for (let i = activeSegIndex + 1; i < currentBranch.segments.length; i++) {
                    const sStart = currentBranch.segments[i - 1].end;
                    const sSeg = currentBranch.segments[i];
                    if (sSeg.type === 'V' && !isLegalVMid(sStart, sSeg.mid)) {
                        sSeg.mid = getLegalVMid(sStart, sSeg.mid);
                    }
                    if (!isSlideLegal(sStart, sSeg.end, sSeg.type, sSeg.mid)) {
                        sSeg.end = findLegalEnd(sStart, sSeg.type, sSeg.end, sSeg.mid);
                    }
                }

                renderUI();
            });
        });
    }

    modalInstance = popupWindow({
        title: t('slideEditorModal.title'),
        customContent: container,
        width: 860,
        maxWidth: '94vw',
        height: 580,
        maxHeight: '88vh',
        whenOpen: () => {
            const customWrapper = container.parentElement;
            const bodyElem = customWrapper?.parentElement;
            if (customWrapper) {
                customWrapper.style.padding = '0';
                customWrapper.style.border = 'none';
                customWrapper.style.background = 'transparent';
                customWrapper.style.height = '100%';
                customWrapper.style.display = 'flex';
                customWrapper.style.flexDirection = 'column';
                customWrapper.style.minHeight = '0';
                customWrapper.style.overflow = 'hidden';
            }
            if (bodyElem && bodyElem.classList.contains('popup-body')) {
                bodyElem.style.overflow = 'hidden';
                bodyElem.style.padding = '0';
                bodyElem.style.gap = '0';
            }
        },
        buttons: [
            {
                text: t('common.cancel'),
                onClick: () => {
                    modalInstance?.close();
                }
            },
            {
                text: t('common.apply'),
                isPrimary: true,
                onClick: () => {
                    const finalStr = buildSlideString(slideData);
                    if (typeof onApply === 'function') {
                        onApply(finalStr);
                    }
                    modalInstance?.close();
                }
            }
        ]
    });

    // 延遲至 DOM 就緒後初始化預覽渲染器並執行首次繪製
    requestAnimationFrame(() => {
        initPreviewRenderer();
        renderUI();
    });
}
