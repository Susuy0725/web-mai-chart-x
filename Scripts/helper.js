import { buildEl } from './core/dom.js';
import { idbGet, idbSet, idbDelete } from "./indexDB.js";
import { audioManager } from "./audioManager.js";
import { loadSkinImages } from "./render/skinLoader.js";
import {
    imgNotExists,
    exColor,
    drawImgAtcenter,
    touchPaths,
    getTouchPaths,
    parseMaidata,
    generatePath,
    getTintedImage,
    clearTintCache,
    getBrightenedImage,
    clearBrightnessCache,
    wSlideRatio,
    clamp,
    easeOutQuad,
    easeInBack,
} from "./render/renderPrimitives.js";
export { audioManager };
export const GRADE_DETUNE = audioManager.GRADE_DETUNE;
export {
    imgNotExists,
    exColor,
    drawImgAtcenter,
    touchPaths,
    getTouchPaths,
    parseMaidata,
    generatePath,
    getTintedImage,
    clearTintCache,
    getBrightenedImage,
    clearBrightnessCache,
    wSlideRatio,
    clamp,
    easeOutQuad,
    easeInBack,
};

import {
    scaleBase,
    innerCirleBase,
    PathRecorder,
    touchRefPos,
    noteRefPos,
    visualNoteRefPos,
    isObject
} from "./core/chartGeometry.js";
export {
    scaleBase,
    innerCirleBase,
    PathRecorder,
    touchRefPos,
    noteRefPos,
    visualNoteRefPos,
    isObject
};

import { SimaiLogicControler } from "./core/simaiLogicControler.js";
export { SimaiLogicControler };

import { videoRender } from "./features/videoRender.js";
export { videoRender };

const baseURL = new URL('../Skin/', import.meta.url).href;

export function getButton(action, type = "control") {
    return document.querySelector(`${type === "control" ? "#playControls .controlButton" : "#utilityContainer .utilityButton"}[data-buttonAction="${action}"]`);
}
/**
* @param {Function} func - 要執行的函式
* @param {number} delay - 延遲時間（毫秒）
*/
export function debounce(func, delay = 300) {
    let timer = null;
    let lastArgs = null;
    let lastThis = null;

    const debounced = function (...args) {
        lastArgs = args;
        lastThis = this;
        if (timer) clearTimeout(timer);

        timer = setTimeout(() => {
            const a = lastArgs;
            const t = lastThis;
            timer = null;
            lastArgs = null;
            lastThis = null;
            func.apply(t, a);
        }, delay);
    };

    debounced.cancel = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        lastArgs = null;
        lastThis = null;
    };

    debounced.flush = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
            const a = lastArgs;
            const t = lastThis;
            lastArgs = null;
            lastThis = null;
            return func.apply(t, a);
        }
    };

    debounced.pending = () => timer !== null;
    return debounced;
}

export function throttle(func, delay = 16) {
    let lastCall = 0;

    return function (...args) {
        const now = Date.now();
        if (now - lastCall >= delay) {
            lastCall = now;
            func.apply(this, args);
        }
    };
}


/*export function drawArrowShape(ctx) {
    const size = 2.5; // 箭頭大小
    ctx.beginPath();
    ctx.moveTo(-size, -size); // 左後
    ctx.lineTo(size, 0);      // 尖端 (朝向前方)
    ctx.lineTo(-size, size);  // 右後
    ctx.lineTo(-size * 0.6, 0); // 往內凹一點點，看起來更像箭頭
    ctx.closePath();
    ctx.fill();
}*/


export const defaultSyntaxColors = {
    note: '#d4d4d4',
    comment: '#508564',
    bpm: '#ffbf5f',
    split: '#c97554',
    time: '#b5cea8',
    slide: '#7EBAF0',
    customSlide: '#c492bf',
    hold: '#9fd47b',
    break: '#FF9707',
    ex: '#d1c70f',
    mine: '#c24e61',
    hanabi: '#d092ef',
    touch: '#7EBAF0',
    comma: '#656b6d',
};

export const defaultLightSyntaxColors = {
    note: '#1f2328',
    comment: '#1a7f37',
    bpm: '#b45309',
    split: '#9a3412',
    time: '#2f6f44',
    slide: '#0369a1',
    customSlide: '#7e22ce',
    hold: '#15803d',
    break: '#c2410c',
    ex: '#a16207',
    mine: '#be123c',
    hanabi: '#9333ea',
    touch: '#0284c7',
    comma: '#6b7280',
};

export const syntaxColorPresets = {
    default: {
        name: 'default',
        colors: { ...defaultSyntaxColors }
    },
    arcade: {
        name: 'arcade',
        colors: {
            note: '#ffffff',
            comment: '#667788',
            bpm: '#00d2be',
            split: '#ffb700',
            time: '#a0e040',
            slide: '#00a2ff',
            customSlide: '#e060ff',
            hold: '#ffcc00',
            break: '#ff3344',
            ex: '#ffe600',
            mine: '#ff2255',
            hanabi: '#ff66cc',
            touch: '#00d8ff',
            comma: '#556677',
        }
    },
    vscode: {
        name: 'vscode',
        colors: {
            note: '#d4d4d4',
            comment: '#6a9955',
            bpm: '#4ec9b0',
            split: '#ce9178',
            time: '#b5cea8',
            slide: '#569cd6',
            customSlide: '#c586c0',
            hold: '#dcdcaa',
            break: '#d7ba7d',
            ex: '#4fc1ff',
            mine: '#f44747',
            hanabi: '#c586c0',
            touch: '#9cdcfe',
            comma: '#808080',
        }
    },
    monokai: {
        name: 'monokai',
        colors: {
            note: '#fcfcfa',
            comment: '#727072',
            bpm: '#ffd866',
            split: '#fc9867',
            time: '#a9dc76',
            slide: '#78dce8',
            customSlide: '#ab9df2',
            hold: '#a9dc76',
            break: '#ff6188',
            ex: '#ffd866',
            mine: '#ff6188',
            hanabi: '#ab9df2',
            touch: '#78dce8',
            comma: '#939293',
        }
    },
    tokyoNight: {
        name: 'tokyoNight',
        colors: {
            note: '#c0caf5',
            comment: '#565f89',
            bpm: '#e0af68',
            split: '#ff9e64',
            time: '#73daca',
            slide: '#7aa2f7',
            customSlide: '#bb9af7',
            hold: '#9ece6a',
            break: '#ff7a93',
            ex: '#2ac3de',
            mine: '#db4b4b',
            hanabi: '#b4f9f8',
            touch: '#7dcfff',
            comma: '#565f89',
        }
    },
    cyberpunk: {
        name: 'cyberpunk',
        colors: {
            note: '#00ffcc',
            comment: '#525266',
            bpm: '#ff007f',
            split: '#ff7700',
            time: '#ffff00',
            slide: '#00ffff',
            customSlide: '#bd00ff',
            hold: '#39ff14',
            break: '#ff073a',
            ex: '#ffe600',
            mine: '#ff0055',
            hanabi: '#ff00d4',
            touch: '#00f0ff',
            comma: '#6e6e80',
        }
    }
};

/**
 * 依據目前主題解析單一語法高亮色（若於淺色模式仍為暗色預設值，自動切換為可讀的淺色預設色）
 * @param {string} key
 * @param {string} [rawColor]
 * @param {'dark'|'light'} [effectiveTheme]
 * @returns {string}
 */
export function resolveSyntaxColor(key, rawColor, effectiveTheme = null) {
    const baseDark = defaultSyntaxColors[key];
    const color = rawColor || baseDark || '#d4d4d4';
    const isLight = effectiveTheme
        ? effectiveTheme === 'light'
        : (typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'light');
    if (isLight && baseDark && defaultLightSyntaxColors[key] && String(color).toLowerCase() === baseDark.toLowerCase()) {
        return defaultLightSyntaxColors[key];
    }
    return color;
}

export function applySyntaxColors(syntaxColors = {}) {
    const root = document.documentElement;
    const highlightLayer = document.getElementById('highlight-layer');
    const colors = { ...defaultSyntaxColors, ...(syntaxColors || {}) };
    Object.entries(colors).forEach(([key, color]) => {
        const resolved = resolveSyntaxColor(key, color);
        const cssVar = `--hl-${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`;
        if (root) root.style.setProperty(cssVar, resolved);
        if (highlightLayer) highlightLayer.style.setProperty(cssVar, resolved);
    });
}

const COMBINED_HIGHLIGHT_REGEX = /(\|\*[\s\S]*?\*\||\|\|.*$)|((?:&lt;[A-Za-z][^&]*?&gt;)|(?:pp)|(?:qq)|(?:&amp;)|[-^vpqszVw]|(?:&lt;)|(?:&gt;))|(\([^()]*\))|(\{[^{}]*\})|(\[[^[\]]*\])|(\,)|(h)|(f)|(b)|(x)|(m)|(([ABCDE])(\d+)|C|C(d+))/gm;

export function escapeHighlightHtml(value) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * 掃描整份文本中已閉合的多行註解 `|* ... *|` 區間（略過單行註解 `||...` 內的 `|*`）。
 * 供虛擬化高亮層在跨越 chunk 邊界時保持多行註解狀態一致。
 * @param {string} text
 * @returns {Array<{start:number,end:number}>}
 */
export function findBlockCommentRanges(text) {
    const ranges = [];
    if (!text || text.indexOf('|*') === -1) return ranges;
    const len = text.length;
    let i = 0;
    while (i < len) {
        const barIdx = text.indexOf('|', i);
        if (barIdx === -1) break;
        const next = text[barIdx + 1];
        if (next === '|') {
            const nlIdx = text.indexOf('\n', barIdx + 2);
            i = nlIdx === -1 ? len : nlIdx + 1;
            continue;
        }
        if (next === '*') {
            const closeIdx = text.indexOf('*|', barIdx + 2);
            if (closeIdx !== -1) {
                ranges.push({ start: barIdx, end: closeIdx + 2 });
                i = closeIdx + 2;
                continue;
            }
        }
        i = barIdx + 1;
    }
    return ranges;
}

/**
 * 將診斷範圍（error / warning / impossible）標準化、夾限、排序並合併重疊區間。
 * @param {number} textLength
 * @param {Array} pos
 * @returns {Array<{start:number,end:number,level:'error'|'warning'|'impossible'}>}
 */
export function normalizeDiagnosticRanges(textLength, pos) {
    if (!Array.isArray(pos) || pos.length === 0 || textLength <= 0) return [];

    const levelRank = (lvl) => (lvl === 'error' ? 3 : (lvl === 'warning' ? 2 : 1));
    const normalizeLevel = (lvl) => (lvl === 'error' ? 'error' : (lvl === 'impossible' ? 'impossible' : 'warning'));

    const normalizeRange = ({ start, end, level = 'warning' }) => {
        const s = Number(start);
        const e = Number(end);
        if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e) return null;
        const clampedS = Math.max(0, Math.min(textLength, s));
        const clampedE = Math.max(0, Math.min(textLength, e));
        if (clampedS >= clampedE) return null;
        return {
            start: clampedS,
            end: clampedE,
            level: normalizeLevel(level)
        };
    };

    const mergeRanges = (validRanges) => {
        const merged = [];
        for (const current of validRanges) {
            if (merged.length === 0) {
                merged.push(current);
            } else {
                const last = merged[merged.length - 1];
                if (current.start < last.end || (current.start === last.end && current.level === last.level)) {
                    last.end = Math.max(last.end, current.end);
                    if (levelRank(current.level) > levelRank(last.level)) {
                        last.level = current.level;
                    }
                } else {
                    merged.push(current);
                }
            }
        }
        return merged;
    };

    if (pos.every(item => item && typeof item === 'object' && 'start' in item && 'end' in item)) {
        const valid = pos
            .map(normalizeRange)
            .filter(Boolean)
            .sort((a, b) => a.start - b.start);
        return mergeRanges(valid);
    }

    if (pos.length === 2 && Array.isArray(pos[0]) && Array.isArray(pos[1])) {
        const [starts, ends] = pos;
        const ranges = [];
        for (let i = 0; i < Math.min(starts.length, ends.length); i++) {
            const range = normalizeRange({ start: starts[i], end: ends[i] });
            if (range) ranges.push(range);
        }
        const valid = ranges.sort((a, b) => a.start - b.start);
        return mergeRanges(valid);
    }

    return [];
}

function highlightCodeSegment(segment) {
    if (!segment) return '';
    const escaped = escapeHighlightHtml(segment);
    return escaped.replace(COMBINED_HIGHLIGHT_REGEX, (match, comment, slide, bpm, split, time, comm, hold, f, bk, ex, mine, touch) => {
        if (comment) return `<span class="hl-comment">${comment}</span>`;
        if (slide) {
            if (slide === '&amp;') return '&amp;';
            if (slide.startsWith('&lt;') && slide.endsWith('&gt;')) {
                return `<span class="hl-custom-slide">${slide}</span>`;
            }
            return `<span class="hl-slide">${slide}</span>`;
        }
        if (touch) return `<span class="hl-touch">${touch}</span>`;
        if (bpm) return `<span class="hl-bpm">${bpm}</span>`;
        if (split) return `<span class="hl-split">${split}</span>`;
        if (time) return `<span class="hl-time">${time}</span>`;
        if (hold) return `<span class="hl-hold">${hold}</span>`;
        if (bk) return `<span class="hl-break">${bk}</span>`;
        if (ex) return `<span class="hl-ex">${ex}</span>`;
        if (mine) return `<span class="hl-mine">${mine}</span>`;
        if (f) return `<span class="hl-hanabi">${f}</span>`;
        if (comm) return `<span class="hl-comma">${comm}</span>`;
        return match;
    });
}

function highlightWithBlockComments(segment, baseOffset, blockCommentRanges) {
    if (!segment) return '';
    if (!blockCommentRanges || blockCommentRanges.length === 0) {
        return highlightCodeSegment(segment);
    }
    const segEnd = baseOffset + segment.length;
    let html = '';
    let cursor = baseOffset;
    for (let i = 0; i < blockCommentRanges.length; i++) {
        const bc = blockCommentRanges[i];
        if (bc.end <= cursor) continue;
        if (bc.start >= segEnd) break;
        const cStart = Math.max(cursor, bc.start);
        const cEnd = Math.min(segEnd, bc.end);
        if (cStart > cursor) {
            html += highlightCodeSegment(segment.slice(cursor - baseOffset, cStart - baseOffset));
        }
        if (cEnd > cStart) {
            html += `<span class="hl-comment">${escapeHighlightHtml(segment.slice(cStart - baseOffset, cEnd - baseOffset))}</span>`;
        }
        cursor = cEnd;
    }
    if (cursor < segEnd) {
        html += highlightCodeSegment(segment.slice(cursor - baseOffset));
    }
    return html;
}

/**
 * 對單一片段文字套用語法高亮、跨段多行註解區間與片段內診斷區間（不附加結尾空白）。
 * @param {string} sliceText
 * @param {Array<{start:number,end:number,level:'error'|'warning'|'impossible'}>} [localDiagnosticRanges=[]]
 * @param {Array<{start:number,end:number}>} [localBlockCommentRanges=[]]
 * @returns {string}
 */
export function getHighlightSlice(sliceText, localDiagnosticRanges = [], localBlockCommentRanges = []) {
    if (!sliceText) return '';
    if (!localDiagnosticRanges || localDiagnosticRanges.length === 0) {
        return highlightWithBlockComments(sliceText, 0, localBlockCommentRanges);
    }
    let html = '';
    let cursor = 0;
    for (let i = 0; i < localDiagnosticRanges.length; i++) {
        const range = localDiagnosticRanges[i];
        if (cursor < range.start) {
            html += highlightWithBlockComments(sliceText.slice(cursor, range.start), cursor, localBlockCommentRanges);
        }
        const cls = range.level === 'error'
            ? 'highlight-error'
            : (range.level === 'impossible' ? 'highlight-impossible' : 'highlight-warning');
        html += `<span class="${cls}">${highlightWithBlockComments(sliceText.slice(range.start, range.end), range.start, localBlockCommentRanges)}</span>`;
        cursor = range.end;
    }
    if (cursor < sliceText.length) {
        html += highlightWithBlockComments(sliceText.slice(cursor), cursor, localBlockCommentRanges);
    }
    return html;
}

export function getHighlight(text, errpos = []) {
    if (!text) {
        return '';
    }
    const ranges = normalizeDiagnosticRanges(text.length, errpos);
    return getHighlightSlice(text, ranges) + (text.endsWith('\n') ? ' ' : '');
}

export function getSimaiDataString(maidata) {
    if (!maidata || typeof maidata !== "object") return "";
    return "&" + Object.entries(maidata)
        .filter(([key, value]) => value.toString().trim().length > 0)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n&");
}
const _popupHistoryStack = [];
let _popupHistorySeq = 0;
let _pushedPopupDepth = 0;
let _ignoringPopupPopstateCount = 0;
let _popupReconcileQueued = false;
let _popupPopstateBound = false;

function ensurePopupPopstateListener() {
    if (_popupPopstateBound || typeof window === 'undefined') return;
    _popupPopstateBound = true;

    window.addEventListener('popstate', (e) => {
        const stateDepth = Math.max(0, Number(e.state?.wmcPopupDepth || 0));

        if (_ignoringPopupPopstateCount > 0) {
            _ignoringPopupPopstateCount--;
            _pushedPopupDepth = stateDepth;
            if (_popupHistoryStack.length > _pushedPopupDepth) {
                schedulePopupHistoryReconcile();
            }
            return;
        }

        if (_popupHistoryStack.length === 0) {
            _pushedPopupDepth = stateDepth;
            return;
        }

        _pushedPopupDepth = Math.min(_pushedPopupDepth, stateDepth);
        while (_popupHistoryStack.length > _pushedPopupDepth) {
            const topEntry = _popupHistoryStack.pop();
            if (topEntry && typeof topEntry.closeFromBack === 'function') {
                topEntry.closeFromBack();
            }
        }
    });
}

function schedulePopupHistoryReconcile() {
    if (_popupReconcileQueued || typeof window === 'undefined' || !window.history) return;
    _popupReconcileQueued = true;

    queueMicrotask(() => {
        _popupReconcileQueued = false;
        const desiredDepth = _popupHistoryStack.length;

        if (desiredDepth > _pushedPopupDepth) {
            while (_pushedPopupDepth < desiredDepth) {
                _pushedPopupDepth++;
                const entry = _popupHistoryStack[_pushedPopupDepth - 1];
                const baseState = (window.history.state && typeof window.history.state === 'object') ? window.history.state : {};
                window.history.pushState(
                    { ...baseState, wmcPopupId: entry.id, wmcPopupDepth: _pushedPopupDepth },
                    ''
                );
            }
        } else if (desiredDepth === _pushedPopupDepth && desiredDepth > 0) {
            const topEntry = _popupHistoryStack[desiredDepth - 1];
            if (window.history.state?.wmcPopupId !== topEntry.id) {
                const baseState = (window.history.state && typeof window.history.state === 'object') ? window.history.state : {};
                window.history.replaceState(
                    { ...baseState, wmcPopupId: topEntry.id, wmcPopupDepth: desiredDepth },
                    ''
                );
            }
        } else if (desiredDepth < _pushedPopupDepth) {
            const delta = _pushedPopupDepth - desiredDepth;
            _pushedPopupDepth = desiredDepth;
            _ignoringPopupPopstateCount += 1;
            window.history.go(-delta);
        }
    });
}

// 彈窗開啟時仍需維持可操作的 body 子元素
const POPUP_INERT_EXEMPT = 'script, style, dialog, #hint-container, .wmc-welcome-overlay, [data-popup-no-inert]';
const _popupBackdrops = [];
const _popupCloseHandlers = new WeakMap();
let _popupEscapeListenerBound = false;
let _popupInertElements = new Set();

function ensurePopupEscapeListener() {
    if (_popupEscapeListenerBound || typeof window === 'undefined') return;
    _popupEscapeListenerBound = true;
    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        if (_popupBackdrops.length === 0) return;
        if (document.querySelector('dialog[open], .wmc-welcome-overlay')) return;
        const topBackdrop = _popupBackdrops[_popupBackdrops.length - 1];
        const closeFn = topBackdrop ? _popupCloseHandlers.get(topBackdrop) : null;
        if (typeof closeFn === 'function') {
            e.preventDefault();
            closeFn();
        }
    });
}

/**
 * 將最上層彈窗之前的元素設為 inert，避免背景被反白、選取或聚焦。
 * 彈窗開啟後才加入 body 的元素（選單、提示框等）不受影響。
 */
function syncPopupInert() {
    const top = _popupBackdrops[_popupBackdrops.length - 1];
    const next = new Set();
    for (let el = top?.previousElementSibling; el; el = el.previousElementSibling) {
        // 原本就帶有 inert 的元素不接手管理，以免關閉時誤解除
        const managed = _popupInertElements.has(el);
        if (!el.matches(POPUP_INERT_EXEMPT) && (managed || !el.inert)) next.add(el);
    }
    _popupInertElements.forEach(el => { if (!next.has(el)) el.inert = false; });
    next.forEach(el => { el.inert = true; });
    _popupInertElements = next;
}

/**
 * popupWindow
 *
 * 新 API：
 * - onOpen(ctx): 開啟後呼叫，可使用 ctx 操作內容、按鈕、進度、關閉等。
 * - onClose(): 關閉後呼叫。
 * - buttons: [{ text, onClick(ctx), hideOnClick, disabled }]
 *
 * 相容舊 API：
 * - closeWhen(close, update, updButtons, setProgress)
 * - whenOpen(update, updButtons, setProgress, contentElem)
 */
export function popupWindow({
    title = "",
    content = "",
    customContent = null,
    buttons = [],
    width = 340,
    maxWidth = 600,
    height = undefined,
    maxHeight = undefined,
    unclosable = false,
    isPage = undefined,
    mode = undefined,
    onOpen,
    onClose,
    closeWhen,
    whenOpen
} = {}) {
    const popupWidth = typeof width === 'number' ? `${width}px` : width;
    const popupHeight = height ? (typeof height === 'number' ? `${height}px` : height) : 'auto';
    const popupMaxHeight = maxHeight ? (typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight) : null;

    // 判定是否為頁面模式 (Page Route) 或 對話框模式 (Dialog)
    // 預設規則：有 customContent 且非手動指定則為 Page，純文字提示 (只有 content) 預設為 Dialog
    const isPageRoute = (isPage !== undefined)
        ? Boolean(isPage)
        : (mode === 'page' ? true : (mode === 'dialog' ? false : Boolean(customContent)));

    const applyContent = (container, value) => {
        container.innerHTML = '';
        container.style.display = '';
        if (!value) {
            container.classList.remove('has-content');
            return;
        }
        container.classList.add('has-content');
        if (value instanceof Node) {
            container.appendChild(value);
            return;
        }
        container.innerHTML = `${value}`;
    };

    const createBtn = (btn, ctx) => {
        const normalized = typeof btn === 'string' ? { text: btn } : btn;
        const button = buildEl('button', { className: 'popup-btn popup-btn-secondary', innerText: normalized.text ?? '按鈕' });

        button.disabled = !!normalized.disabled;
        button.onclick = () => {
            if (normalized.disabled) return;
            if (typeof normalized.onClick === 'function') {
                const compatArg = Object.assign(
                    (...args) => ctx.close(...args),
                    ctx
                );
                if (normalized.onClick.length <= 1) {
                    // support both new API (ctx) and legacy single-arg close callback
                    normalized.onClick(compatArg);
                } else {
                    // backward compatibility: onClick(close, update, updButtons, contentElem)
                    normalized.onClick(ctx.close, ctx.setContent, ctx.setButtons, ctx.elements.content, compatArg);
                }
            }
            if (normalized.hideOnClick) ctx.close();
        };
        return button;
    };

    // 1. 建立背景 (Backdrop)
    const backdrop = buildEl('div', {
        className: isPageRoute ? 'popup-backdrop popup-backdrop-page' : 'popup-backdrop popup-backdrop-dialog',
    });

    // 2. 建立彈窗主體 (Popup)
    const popup = buildEl('div', { className: isPageRoute ? 'popup-window popup-page' : 'popup-window popup-dialog' });
    popup.style.setProperty('--popup-max-width', maxWidth ? (typeof maxWidth === 'number' ? `${maxWidth}px` : maxWidth) : '90%');
    popup.style.setProperty('--popup-width', title ? popupWidth : 'fit-content');
    popup.style.setProperty('--popup-height', popupHeight);
    if (popupMaxHeight) {
        popup.style.setProperty('--popup-max-height', popupMaxHeight);
    }

    // 3. 建立頂部導覽列 (Header / AppBar)
    const headerElem = buildEl('div', { className: 'popup-header' });
    if (!title) headerElem.classList.add('no-title');

    let closeBtn = null;
    if (!unclosable) {
        let pointerDownOnBackdrop = false;
        backdrop.addEventListener('pointerdown', (e) => {
            pointerDownOnBackdrop = (e.target === backdrop);
        });
        backdrop.addEventListener('pointercancel', () => {
            pointerDownOnBackdrop = false;
        });
        backdrop.addEventListener('click', (e) => {
            // 必須從 backdrop 本身按下並於 backdrop 放開才關閉，避免彈窗內拖曳移出至背景時誤觸關閉
            const startedOnBackdrop = pointerDownOnBackdrop;
            pointerDownOnBackdrop = false;
            if (startedOnBackdrop && e.target === backdrop) {
                closePopup();
            }
        });
        closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'popup-close-btn';
        closeBtn.setAttribute('aria-label', isPageRoute ? 'Back' : 'Close');
        closeBtn.innerHTML = isPageRoute
            ? `
                <span class="material-symbols-outlined popup-icon-close" translate="no">close_small</span>
                <span class="material-symbols-outlined popup-icon-back" translate="no">arrow_back</span>
              `
            : `<span class="material-symbols-outlined popup-icon-close" translate="no">close_small</span>`;
        closeBtn.onclick = () => closePopup();
        headerElem.appendChild(closeBtn);
    }

    const titleElem = buildEl('h2', { className: 'popup-title' });
    if (!title) titleElem.style.display = 'none';
    titleElem.innerText = title;
    headerElem.appendChild(titleElem);

    if (!title && unclosable) {
        headerElem.style.display = 'none';
    }

    const progressContainer = buildEl('div', { className: 'popup-progress-container' });
    const progressBar = buildEl('div', { className: 'popup-progress-bar' });
    progressContainer.appendChild(progressBar);

    // Scrollable content wrapper
    const bodyElem = buildEl('div', { className: 'popup-body' });

    const contentElem = buildEl('div', { className: 'popup-content' });
    applyContent(contentElem, typeof content === 'string' ? content.trim() : content);

    const customContentElem = buildEl('div', { className: 'popup-custom-content' });

    bodyElem.append(contentElem, customContentElem);

    const btnContainer = buildEl('div', { className: 'popup-buttons' });

    // --- 功能函式 ---

    let closed = false;
    const isMobileBreakpoint = () => window.innerWidth <= 440;
    const historyEntry = (!unclosable && typeof window !== 'undefined' && window.history)
        ? { id: ++_popupHistorySeq, closeFromBack: () => closePopupInternal(true) }
        : null;

    if (historyEntry) {
        ensurePopupPopstateListener();
        _popupHistoryStack.push(historyEntry);
        schedulePopupHistoryReconcile();
    }

    const closePopup = () => closePopupInternal(false);

    if (!unclosable) {
        _popupCloseHandlers.set(backdrop, closePopup);
        ensurePopupEscapeListener();
    }

    const closePopupInternal = (fromHistoryBack = false) => {
        if (closed) return;
        closed = true;
        ctx.isClosed = true;
        _popupCloseHandlers.delete(backdrop);

        // 不等關閉動畫結束就解除背景 inert，讓呼叫端可立即聚焦編輯器
        const backdropIdx = _popupBackdrops.indexOf(backdrop);
        if (backdropIdx !== -1) _popupBackdrops.splice(backdropIdx, 1);
        syncPopupInert();
        const active = document.activeElement;
        if ((active === document.body || backdrop.contains(active)) && previousFocus?.isConnected && !previousFocus.closest('[inert]')) {
            previousFocus.focus({ preventScroll: true });
        }

        if (historyEntry) {
            const idx = _popupHistoryStack.indexOf(historyEntry);
            if (idx !== -1) {
                _popupHistoryStack.splice(idx, 1);
            }
            if (!fromHistoryBack) {
                schedulePopupHistoryReconcile();
            }
        }

        backdrop.style.pointerEvents = 'none';
        backdrop.style.opacity = '0';

        if (isMobileBreakpoint() && isPageRoute) {
            // 移動端全螢幕 Page Route: 向右滑出
            popup.animate([
                { transform: 'translateX(0)', opacity: 1 },
                { transform: 'translateX(100%)', opacity: 0.8 }
            ], { duration: 240, easing: 'cubic-bezier(0.3, 0, 0.8, 0.15)' }).onfinish = () => {
                backdrop.remove();
                if (typeof onClose === 'function') onClose();
            };
        } else if (!isPageRoute) {
            // Dialog 模式: 縮放淡出
            popup.animate([
                { transform: 'scale(1)', opacity: 1 },
                { transform: 'scale(0.88)', opacity: 0 }
            ], { duration: 150, easing: 'ease-in' }).onfinish = () => {
                backdrop.remove();
                if (typeof onClose === 'function') onClose();
            };
        } else {
            // 桌面端 Page 彈窗: 3D 旋轉淡出
            popup.animate([
                { transform: 'rotateX(0deg)', opacity: 1 },
                { transform: 'rotateX(30deg)', opacity: 0 }
            ], { duration: 200, easing: 'ease-in' }).onfinish = () => {
                backdrop.remove();
                if (typeof onClose === 'function') onClose();
            };
        }
    };

    const setContent = (value) => {
        applyContent(contentElem, value);
        customContentElem.classList.remove('has-content');
    };

    const setCustomContent = (value) => {
        customContentElem.innerHTML = '';
        if (!value) {
            customContentElem.classList.remove('has-content');
            return;
        }
        customContentElem.classList.add('has-content');
        if (value instanceof Node) {
            customContentElem.appendChild(value);
            return;
        }
        customContentElem.innerHTML = `${value}`;
        contentElem.style.display = 'none';
    };

    const ctx = {
        close: closePopup,
        setContent,
        setCustomContent,
        setButtons: (newBtns = []) => setButtons(newBtns),
        setProgress: (pct) => {
            progressContainer.style.display = 'block';
            progressBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        },
        isClosed: false,
        isPage: isPageRoute,
        elements: {
            backdrop,
            popup,
            header: headerElem,
            title: titleElem,
            closeButton: closeBtn,
            body: bodyElem,
            content: contentElem,
            customContent: customContentElem,
            progressBar,
            buttons: btnContainer
        }
    };

    const setButtons = (newBtns = []) => {
        btnContainer.innerHTML = '';
        btnContainer.style.display = newBtns.length ? 'flex' : 'none';
        btnContainer.classList.toggle('popup-buttons-vertical', newBtns.length >= 3);
        newBtns.forEach(btn => {
            btnContainer.appendChild(createBtn(btn, ctx));
        });
    };

    // --- 初始化組合 ---

    popup.append(headerElem, progressContainer, bodyElem, btnContainer);

    if (customContent) {
        setCustomContent(customContent);
    }

    backdrop.appendChild(popup);
    const previousFocus = document.activeElement;
    document.body.appendChild(backdrop);
    _popupBackdrops.push(backdrop);
    syncPopupInert();

    // 啟動動畫
    requestAnimationFrame(() => {
        backdrop.style.opacity = '1';
        if (isMobileBreakpoint() && isPageRoute) {
            // 移動端全螢幕 Page: 自右側滑入
            popup.animate([
                { transform: 'translateX(100%)' },
                { transform: 'translateX(0)' }
            ], { duration: 280, easing: 'cubic-bezier(0.05, 0.7, 0.1, 1.0)' });
        } else if (!isPageRoute) {
            // Dialog 模式: 縮放彈入
            popup.animate([
                { transform: 'scale(0.85)', opacity: 0 },
                { transform: 'scale(1)', opacity: 1 }
            ], { duration: 180, easing: 'cubic-bezier(0.12, 0.8, 0.32, 1)' });
        } else {
            // 桌面端 Page: 3D 浮起彈入
            popup.animate([
                { transform: 'rotateX(30deg) scaleY(0.75) scaleX(0.8)', opacity: 0 },
                { transform: 'rotateX(0deg) scaleY(1) scaleX(1)', opacity: 1 }
            ], { duration: 200, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
        }
    });

    // 執行回調
    setButtons(buttons);

    if (typeof closeWhen === 'function') {
        // backward compatibility
        closeWhen(ctx.close, ctx.setContent, ctx.setButtons, ctx.setProgress);
    }

    if (typeof whenOpen === 'function') {
        // backward compatibility
        whenOpen(ctx.setContent, ctx.setButtons, ctx.setProgress, contentElem);
    }

    if (typeof onOpen === 'function') {
        onOpen(ctx);
    }

    return ctx;
}
function syncToastContainerPosition(container) {
    if (!container) return;
    const hasPageModal = Boolean(document.querySelector('.popup-backdrop-page, .popup-page'));
    const hasAnyModal = hasPageModal || Boolean(document.querySelector('.popup-backdrop, .wmc-welcome-overlay.active, .popup-window, dialog[open]'));
    container.classList.toggle('has-popup', hasAnyModal);
    container.classList.toggle('has-popup-page', hasPageModal);
}

export function simpleToast(options = {}) {
    const opts = typeof options === 'string' ? { title: options } : (options || {});
    const {
        id = null,
        extensionId = null,
        title = "",
        content = "",
        detail = "",
        timeout = 2500,
        type = "info",
        showProgress = true,
        progress = null,
        closable = null,
        buttons = null,
        onClose = null
    } = opts;

    const MAX_TOASTS = 4;

    let container = document.getElementById('hint-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'hint-container';
        document.body.appendChild(container);
    }
    syncToastContainerPosition(container);

    // ==========================================
    // 檢查現有同 ID 的 Toast，原地更新而非重複建立
    // ==========================================
    if (id) {
        const existing = [...container.children].find(el => el._toastId === id && !el._isRemoving);
        if (existing && existing._toastController) {
            existing._toastController.update({
                title,
                content,
                detail,
                type,
                showProgress,
                progress,
                closable,
                buttons,
                timeout,
                onClose
            });
            return existing._toastController;
        }
    }

    // ==========================================
    // 限制最大 toast 數量，平滑關閉最舊的 toast
    // ==========================================
    const activeToasts = [...container.children].filter(v => !v._isRemoving);
    if (activeToasts.length >= MAX_TOASTS) {
        const oldest = activeToasts[0];
        oldest?._triggerRemove?.();
    }

    // ==========================================
    // 建立 toast 元素與子結構
    // ==========================================
    const popup = buildEl('div', { className: `toast-item toast-${type}` });
    if (id) {
        popup._toastId = id;
        popup.dataset.toastId = id;
    }
    if (extensionId) {
        popup._extensionId = extensionId;
        popup.dataset.extensionId = extensionId;
    }

    const contentWrapper = buildEl('div', { className: 'toast-content-wrapper' });

    // Header (Title & Close Button)
    const headerRow = buildEl('div', { className: 'toast-header-row' });

    const titleEl = buildEl('span', { className: 'toast-title', textContent: title });
    headerRow.appendChild(titleEl);

    const closeBtn = buildEl('button', { className: 'toast-close-btn', type: 'button', 'aria-label': 'Close', textContent: '✕' });
    headerRow.appendChild(closeBtn);

    contentWrapper.appendChild(headerRow);

    // Body Text
    const bodyEl = buildEl('div', { className: 'toast-body-text', textContent: content });
    if (!content) bodyEl.style.display = 'none';
    contentWrapper.appendChild(bodyEl);

    // Detail Text
    const detailEl = buildEl('div', { className: 'toast-detail-text', textContent: detail });
    if (!detail) detailEl.style.display = 'none';
    contentWrapper.appendChild(detailEl);

    // Actions Row
    const actionsRow = buildEl('div', { className: 'toast-actions-row' });
    actionsRow.style.display = 'none';
    contentWrapper.appendChild(actionsRow);

    popup.appendChild(contentWrapper);

    // Progress Track & Bar
    const progressTrack = buildEl('div', { className: 'toast-progress-track' });
    const progressBar = buildEl('div', { className: 'toast-progress-bar' });
    progressTrack.appendChild(progressBar);
    popup.appendChild(progressTrack);

    container.appendChild(popup);

    // 觸發展開動畫 (Accordion)
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            if (!popup._isRemoving) {
                popup.classList.add('toast-show');
            }
        });
    });

    // ==========================================
    // 狀態與計時器管理
    // ==========================================
    let timer = null;
    let remainingTime = typeof timeout === 'number' ? timeout : 0;
    let startTime = Date.now();
    let isCountdownActive = false;
    let currentOnClose = typeof onClose === 'function' ? onClose : null;

    const removePopup = (isManualClose = false) => {
        if (popup._isRemoving) return;
        popup._isRemoving = true;

        if (timer) {
            clearTimeout(timer);
            timer = null;
        }

        if (isManualClose && typeof currentOnClose === 'function') {
            try {
                currentOnClose(controller);
            } catch (err) {
                console.error('[simpleToast] onClose error:', err);
            }
        }

        popup.classList.remove('toast-show');
        popup.classList.add('toast-removing');

        setTimeout(() => {
            popup.remove();
            if (container && container.children.length === 0) {
                container.remove();
            }
        }, 320);
    };

    popup._triggerRemove = () => removePopup(false);

    closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removePopup(true);
    });

    // 點擊關閉：除點擊操作按鈕外，點擊 Toast 任意區域皆可直接手動關閉
    popup.addEventListener('click', (e) => {
        if (e.target.closest('.toast-btn')) return;
        removePopup(true);
    });

    function setupCountdown(ms) {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        remainingTime = ms;
        if (ms > 0) {
            startTime = Date.now();
            isCountdownActive = true;
            timer = setTimeout(removePopup, ms);
            if (showProgress !== false) {
                progressTrack.style.display = 'block';
                progressBar.classList.add('toast-progress-bar-countdown');
                progressBar.style.animationDuration = `${ms}ms`;
                progressBar.style.transform = '';
            } else {
                progressTrack.style.display = 'none';
            }
        } else {
            isCountdownActive = false;
            if (progress == null) {
                progressTrack.style.display = 'none';
            }
        }
    }

    // 滑鼠 Hover 暫停倒數與動畫
    popup.addEventListener('mouseenter', () => {
        if (isCountdownActive) {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            const elapsed = Date.now() - startTime;
            remainingTime = Math.max(0, remainingTime - elapsed);
        }
    });

    popup.addEventListener('mouseleave', () => {
        if (isCountdownActive && !popup._isRemoving) {
            if (remainingTime > 0) {
                startTime = Date.now();
                timer = setTimeout(removePopup, remainingTime);
            } else {
                // 若停留在 Toast 期間已達倒數上限，滑鼠移開時立即關閉
                removePopup();
            }
        }
    });

    // 備用保險：進度條動畫播畢後，若滑鼠不在上方則立即關閉
    progressBar.addEventListener('animationend', () => {
        if (isCountdownActive && !popup._isRemoving) {
            if (!popup.matches(':hover')) {
                removePopup();
            } else {
                remainingTime = 0;
            }
        }
    });

    function renderButtons(btnList, controller) {
        actionsRow.innerHTML = '';
        if (Array.isArray(btnList) && btnList.length > 0) {
            actionsRow.style.display = 'flex';
            for (const btnConf of btnList) {
                const btn = buildEl('button', { type: 'button' });
                const isPrimary = btnConf.primary !== false && (btnConf.primary === true || btnConf.type === 'primary');
                btn.className = `toast-btn ${isPrimary ? 'toast-btn-primary' : 'toast-btn-secondary'}`;
                btn.textContent = btnConf.text || '';
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (typeof btnConf.onClick === 'function') {
                        const result = btnConf.onClick(controller);
                        if (result !== false) {
                            removePopup();
                        }
                    } else {
                        removePopup();
                    }
                });
                actionsRow.appendChild(btn);
            }
        } else {
            actionsRow.style.display = 'none';
        }
    }

    function applyState({
        title: newTitle,
        content: newContent,
        detail: newDetail,
        type: newType,
        showProgress: newShowProgress,
        progress: newProgress,
        closable: newClosable,
        buttons: newButtons,
        timeout: newTimeout,
        onClose: newOnClose
    }) {
        if (newOnClose !== undefined) {
            currentOnClose = typeof newOnClose === 'function' ? newOnClose : null;
        }
        if (newType) {
            popup.className = `toast-item toast-${newType} toast-show`;
        }

        const shouldShowClose = newClosable !== false && (newClosable === true || Boolean(newTitle) || (newButtons && newButtons.length > 0) || newTimeout === 0);
        closeBtn.style.display = shouldShowClose ? 'flex' : 'none';

        if (newTitle !== undefined) {
            titleEl.textContent = newTitle;
            headerRow.style.display = (newTitle || shouldShowClose) ? 'flex' : 'none';
        }

        if (newContent !== undefined) {
            bodyEl.textContent = newContent;
            bodyEl.style.display = newContent ? 'flex' : 'none';
        }

        if (newDetail !== undefined) {
            detailEl.textContent = newDetail;
            detailEl.style.display = newDetail ? 'block' : 'none';
        }

        if (newButtons !== undefined) {
            renderButtons(newButtons, controller);
        }

        if (newProgress != null) {
            // 手動進度模式
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            isCountdownActive = false;
            progressTrack.style.display = 'block';
            progressBar.classList.remove('toast-progress-bar-countdown');
            const ratio = Math.max(0, Math.min(100, Number(newProgress))) / 100;
            progressBar.style.transform = `scaleX(${ratio})`;
        } else if (newTimeout !== undefined) {
            setupCountdown(newTimeout);
        }
    }

    const controller = {
        id,
        extensionId,
        element: popup,
        close: removePopup,
        update: (newOpts) => {
            applyState(newOpts);
            syncToastContainerPosition(container);
            return controller;
        },
        setProgress: (pct, detailText) => {
            progressTrack.style.display = 'block';
            progressBar.classList.remove('toast-progress-bar-countdown');
            const ratio = Math.max(0, Math.min(100, Number(pct))) / 100;
            progressBar.style.transform = `scaleX(${ratio})`;
            if (detailText !== undefined) {
                detailEl.textContent = detailText;
                detailEl.style.display = detailText ? 'block' : 'none';
            }
            return controller;
        },
        setContent: (text) => {
            bodyEl.textContent = text;
            return controller;
        },
        setTitle: (text) => {
            titleEl.textContent = text;
            headerRow.style.display = (text || closeBtn.style.display !== 'none') ? 'flex' : 'none';
            return controller;
        },
        setDetail: (text) => {
            detailEl.textContent = text;
            detailEl.style.display = text ? 'block' : 'none';
            return controller;
        },
        setType: (newType) => {
            popup.className = `toast-item toast-${newType} toast-show`;
            return controller;
        },
        setButtons: (btnList) => {
            renderButtons(btnList, controller);
            return controller;
        }
    };

    popup._toastController = controller;

    // 初始渲染狀態
    applyState({
        title,
        content,
        detail,
        type,
        showProgress,
        progress,
        closable,
        buttons,
        timeout: (progress != null) ? 0 : timeout
    });

    return controller;
}

const idbSkinCacheAdapter = {
    get: (key) => idbGet(key),
    set: (key, val) => idbSet(key, val),
    delete: (key) => idbDelete(key),
};

/**
 * 載入所有圖片素材，支援進度回報（委派給獨立跨環境 loadSkinImages 並注入 IndexedDB 快取）。
 * @param {Function} onProgress - 回傳 (目前百分比, 當前 Key)
 */
export async function loadAllImages(onProgress, skinName = 'Default') {
    return await loadSkinImages({
        baseUrl: baseURL,
        skinName,
        onProgress,
        loadSecondary: 'background',
        cache: idbSkinCacheAdapter,
        legacyFallbackCacheKeys: true,
    });
}

export function formatSize(size) {
    if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return '0 B';
    if (size < 1024) return `${Math.round(size)} B`;
    const units = ['KiB', 'MiB', 'GiB', 'TiB'];
    let value = size;
    for (const unit of units) {
        value /= 1024;
        if (value < 1024 || unit === 'TiB') return `${value.toFixed(1)} ${unit}`;
    }
    return `${value.toFixed(1)} TiB`;
}

/**
 * 拆出音符 token 前後的 <...> 標籤（單一數字的 <n> 視為內容而保留）
 */
function extractEdgeTags(token) {
    let prefix = '';
    let current = token;
    while (current.startsWith('<')) {
        const closeIndex = current.indexOf('>');
        if (closeIndex <= 0) break;
        const inner = current.slice(1, closeIndex);
        if (inner.length === 1 && /^[0-9]$/.test(inner)) break;
        prefix += current.slice(0, closeIndex + 1);
        current = current.slice(closeIndex + 1);
    }

    let suffix = '';
    while (current.endsWith('>')) {
        const openIndex = current.lastIndexOf('<');
        if (openIndex < 0) break;
        const inner = current.slice(openIndex + 1, current.length - 1);
        if (inner.length === 1 && /^[0-9]$/.test(inner)) break;
        suffix = current.slice(openIndex) + suffix;
        current = current.slice(0, openIndex);
    }

    return { prefix, content: current, suffix };
}

export const contantRotate = (selected, direction) => {
    if (typeof selected !== 'string' || selected.length === 0) return selected;

    const bracketPairs = {
        '[': ']',
        '{': '}',
        '(': ')'
    };

    const rotateDigit = (digit) => {
        const base = parseInt(digit, 10);
        if (Number.isNaN(base) || base < 1 || base > 8) return digit;
        return String(((base - 1 + direction) % 8 + 8) % 8 + 1);
    };


    const processContent = (content) => {
        const stack = [];
        let result = '';
        let lastOldDigit = null;
        let lastNewDigit = null;
        let firstOldDigit = null;
        let firstNewDigit = null;

        for (let i = 0; i < content.length; i++) {
            const ch = content[i];
            if (bracketPairs[ch]) {
                stack.push(bracketPairs[ch]);
                result += ch;
                continue;
            }
            if (stack.length > 0) {
                if (ch === stack[stack.length - 1]) {
                    stack.pop();
                }
                result += ch;
                continue;
            }
            if (ch >= '1' && ch <= '8') {
                const oldD = parseInt(ch, 10);
                const rotated = rotateDigit(ch);
                const newD = parseInt(rotated, 10);

                lastOldDigit = oldD;
                lastNewDigit = newD;
                if (firstOldDigit === null) {
                    firstOldDigit = oldD;
                    firstNewDigit = newD;
                }
                result += rotated;
            } else if (ch === '*') {
                lastOldDigit = firstOldDigit;
                lastNewDigit = firstNewDigit;
                result += ch;
            } else if (ch === '<' || ch === '>') {
                if (lastOldDigit !== null && lastNewDigit !== null) {
                    const oldFlip = (lastOldDigit >= 3 && lastOldDigit <= 6);
                    const newFlip = (lastNewDigit >= 3 && lastNewDigit <= 6);
                    if (oldFlip !== newFlip) {
                        result += (ch === '<' ? '>' : '<');
                    } else {
                        result += ch;
                    }
                } else {
                    result += ch;
                }
            } else {
                result += ch;
            }
        }
        return result;
    };

    return selected.split(/(\s*,\s*)/).map((part, index) => {
        if (index % 2 === 1) return part;
        const { prefix, content, suffix } = extractEdgeTags(part);
        return prefix + processContent(content) + suffix;
    }).join('');
};
export function flipSelectedText(selected, deMap, transformDigit, swapPairs = {}) {
    if (typeof selected !== 'string') return selected;

    const bracketPairs = {
        '[': ']',
        '{': '}',
        '(': ')'
    };


    const processContent = (content) => {
        const stack = [];
        let result = '';

        for (let i = 0; i < content.length; i++) {
            const ch = content[i];
            if (bracketPairs[ch]) {
                stack.push(bracketPairs[ch]);
                result += ch;
                continue;
            }

            if (stack.length > 0) {
                if (ch === stack[stack.length - 1]) {
                    stack.pop();
                }
                result += ch;
                continue;
            }

            const up = ch.toUpperCase();
            if (up === 'C') {
                const next = content[i + 1];
                if (next === '1') {
                    result += ch + next;
                    i++;
                    continue;
                }
                result += ch;
                continue;
            }

            if (up === 'D' || up === 'E') {
                const next = content[i + 1];
                if (next && /\d/.test(next)) {
                    const d = parseInt(next, 10);
                    if (d >= 1 && d <= 8) {
                        const mapped = deMap[d];
                        result += ch + mapped.toString();
                        i++;
                        continue;
                    }
                }
                result += ch;
                continue;
            }

            if (/\d/.test(ch)) {
                result += transformDigit(ch);
                continue;
            }

            if (swapPairs[ch]) {
                result += swapPairs[ch];
                continue;
            }

            result += ch;
        }

        return result;
    };

    return selected.split(/(\s*,\s*)/).map((part, index) => {
        if (index % 2 === 1) return part;
        const { prefix, content, suffix } = extractEdgeTags(part);
        return prefix + processContent(content) + suffix;
    }).join('');
}

// 確保 .backgroundContainer 永遠為父容器內最大的正方形
function updateBackgroundSquare(canvasContainerEl) {
    if (!canvasContainerEl) return;
    const bg = canvasContainerEl.querySelector('.backgroundContainer');
    if (!bg) return;
    const rect = canvasContainerEl.getBoundingClientRect();
    const side = Math.max(0, Math.min(rect.width, rect.height));
    bg.style.width = side + 'px';
    bg.style.height = side + 'px';
    // keep centered
    bg.style.left = '50%';
    bg.style.top = '50%';
    bg.style.transform = 'translate(-50%, -50%)';
}
const _cEl = document.getElementById('canvasContainer');
// 監聽容器尺寸變化（ResizeObserver 優先），並在視窗 resize 時也更新
try {
    if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => updateBackgroundSquare(_cEl));
        ro.observe(_cEl);
    }
} catch (e) {
    // ignore
}
window.addEventListener('resize', () => updateBackgroundSquare(_cEl));
// 初次更新
setTimeout(() => updateBackgroundSquare(_cEl), 0);

const activeDebug = () => {
    const debugInfoEl = document.createElement('div');
    debugInfoEl.style.position = 'fixed';
    debugInfoEl.style.minWidth = '50px';
    debugInfoEl.style.minHeight = '50px';
    debugInfoEl.style.top = '10px';
    debugInfoEl.style.right = '10px';
    debugInfoEl.style.padding = '5px 10px';
    debugInfoEl.style.backgroundColor = 'rgba(24, 171, 122, 0.58)';
    debugInfoEl.style.color = '#fff';
    debugInfoEl.style.fontSize = '12px';
    debugInfoEl.style.zIndex = '10000';
    debugInfoEl.dataset.popupNoInert = '';
    debugInfoEl.style.cursor = 'move'; // 提示使用者這可以拖曳
    debugInfoEl.style.userSelect = 'none'; // 防止拖曳時不小心選取到文字

    // 拖曳邏輯變數
    let isDragging = false;
    let offsetX, offsetY;

    debugInfoEl.addEventListener('mousedown', (e) => {
        isDragging = true;
        // 計算滑鼠點擊點與元素左上角的相對距離
        const rect = debugInfoEl.getBoundingClientRect();
        offsetX = e.clientX - rect.left;
        offsetY = e.clientY - rect.top;
    });

    // 監聽 window 而不是元素本身，這樣滑鼠移太快才不會斷掉
    window.addEventListener('mousemove', (e) => {
        if (!isDragging) return;

        // 計算新位置
        let newX = e.clientX - offsetX;
        let newY = e.clientY - offsetY;

        // 限制不要拖出視窗外（選用，如果你想讓它隨便飛可以刪掉邊界限制）
        const maxX = window.innerWidth - debugInfoEl.offsetWidth;
        const maxY = window.innerHeight - debugInfoEl.offsetHeight;
        newX = Math.max(0, Math.min(newX, maxX));
        newY = Math.max(0, Math.min(newY, maxY));

        // 因為原本設定了 right: 10px，拖曳時我們改用 left 和 top 來精準定位
        debugInfoEl.style.right = 'auto';
        debugInfoEl.style.left = `${newX}px`;
        debugInfoEl.style.top = `${newY}px`;
    });

    window.addEventListener('mouseup', () => {
        isDragging = false;
    });

    document.body.appendChild(debugInfoEl);
    window.debugInfoEl = debugInfoEl;
}

window.activeDebug = activeDebug;

export function loadScript(src) {
    return new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[src="${src}"]`);
        if (existing) {
            if (existing.dataset.loaded === 'true') {
                return resolve();
            }
            existing.addEventListener('load', () => resolve(), { once: true });
            existing.addEventListener('error', (e) => reject(e), { once: true });
            return;
        }
        const script = buildEl('script', { src: src });
        script.onload = () => {
            script.dataset.loaded = 'true';
            resolve();
        };
        script.onerror = (err) => reject(err);
        document.head.appendChild(script);
    });
}

export async function ensureMediabunny() {
    if (window.Mediabunny) return window.Mediabunny;
    await loadScript('Scripts/mediabunny.cjs');
    return window.Mediabunny;
}

export async function ensureJSZip() {
    if (window.JSZip) return window.JSZip;
    try {
        await loadScript(new URL('./jszip.min.js', import.meta.url).href);
    } catch (_) {
        // 本地載入失敗時改用備用 CDN
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
    }
    if (window.JSZip) return window.JSZip;
    throw new Error('無法載入 JSZip 函式庫，打包流程中斷。');
}

export async function ensureSupabase() {
    if (globalThis.supabase?.createClient) return globalThis.supabase;
    await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2');
    return globalThis.supabase;
}

export async function ensureJsMediaTags() {
    if (window.jsmediatags) return window.jsmediatags;
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jsmediatags/3.9.5/jsmediatags.min.js');
    return window.jsmediatags;
}
/**
 * 禁用手機/瀏覽器的「滑動上一頁/下一頁」與「下拉重新整理」原生手勢
 */
export function disableNavigationGestures() {
    if (typeof window === 'undefined') return;

    // 1. 禁用邊緣滑動歷史導覽手勢 (iOS Safari / Android Chrome 側滑上一頁/下一頁)
    let touchStartX = 0;
    let touchStartY = 0;
    let isEdgeTouch = false;

    window.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;

            // 判斷觸控起點是否在螢幕兩側邊緣 24px 內
            isEdgeTouch = touchStartX < 24 || touchStartX > window.innerWidth - 24;

            // 若點擊目標為按鈕或可互動元件，絕不在此階段阻止 touchstart，以保證正常觸發 click 事件
            const isInteractive = e.target && e.target.closest('button, [role="button"], .utilityButton, input, select, textarea, a, label, #utilityContainer');
            if (isInteractive) {
                isEdgeTouch = false;
                return;
            }
        }
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
        if (!e.cancelable || !e.touches) return;

        // 多指觸控 (如雙指捏合 Pinch-to-zoom) 一律阻斷，防止頁面縮放
        if (e.touches.length > 1) {
            e.preventDefault();
            return;
        }

        const currentY = e.touches[0].clientY;
        const currentX = e.touches[0].clientX;

        // 邊緣滑動歷史導覽手勢阻斷 (側滑上一頁/下一頁)
        if (isEdgeTouch) {
            const diffX = Math.abs(currentX - touchStartX);
            const diffY = Math.abs(currentY - touchStartY);
            if (diffX > 5 && diffX > diffY) {
                e.preventDefault();
                return;
            }
        }

        const deltaX = Math.abs(currentX - touchStartX);
        const deltaY = Math.abs(currentY - touchStartY);
        const isPullingDown = currentY > touchStartY && deltaY > deltaX;

        // 橫向滑動為主或位於頂部水平工具列內時，不阻斷原生觸控捲動
        if (!isPullingDown) return;
        if (e.target && e.target.closest('#topUtilityBtns, .utility-row')) {
            return;
        }

        let el = e.target;
        let canScrollDown = false;
        while (el && el !== document.body && el !== document.documentElement) {
            const style = window.getComputedStyle(el);
            const overflowY = style.overflowY;
            if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
                // 如果已經在最頂端還往下拉，阻斷它以避免觸發 pull-to-refresh
                if (el.scrollTop <= 0) {
                    canScrollDown = false;
                } else {
                    canScrollDown = true;
                }
                break;
            }
            el = el.parentElement;
        }

        if (!canScrollDown) {
            e.preventDefault();
        }
    }, { passive: false });

    // 3. 禁用 iOS Safari 專屬手勢縮放 (Pinch-to-zoom)
    document.addEventListener('gesturestart', (e) => {
        if (e.cancelable) e.preventDefault();
    }, { passive: false });
    document.addEventListener('gesturechange', (e) => {
        if (e.cancelable) e.preventDefault();
    }, { passive: false });
    document.addEventListener('gestureend', (e) => {
        if (e.cancelable) e.preventDefault();
    }, { passive: false });

    // 4. 禁用雙點放大 (Double-tap to zoom)
    let lastTouchEndTime = 0;
    document.addEventListener('touchend', (e) => {
        const now = Date.now();
        // 若在 300ms 內快速連續點擊兩次
        if (now - lastTouchEndTime <= 300) {
            // 若點擊目標為按鈕或可互動元件，允許高速連點，不阻斷 click 生成
            const isInteractive = e.target && e.target.closest('button, [role="button"], .utilityButton, input, select, textarea, a, label, #utilityContainer');
            if (!isInteractive) {
                if (e.cancelable) {
                    e.preventDefault();
                }
            }
        }
        lastTouchEndTime = now;
    }, { passive: false });
}

/**
 * 同步難度下拉選單各選項的譜面資料指示狀態 (data-has-data)
 * @param {HTMLSelectElement|null} selectEl
 * @param {Object|null} maidata
 * @param {string|number|null} [activeDiff=null]
 * @param {string|null} [activeContent=null]
 */
export function syncDifficultySelectIndicators(selectEl, maidata, activeDiff = null, activeContent = null) {
    if (!selectEl || !selectEl.options) return;
    const activeKey = activeDiff != null ? String(activeDiff) : null;
    for (let i = 0; i < selectEl.options.length; i++) {
        const opt = selectEl.options[i];
        const diffVal = String(opt.value);
        let rawChart;
        if (activeKey !== null && diffVal === activeKey && typeof activeContent === 'string') {
            rawChart = activeContent;
        } else {
            rawChart = maidata?.[`inote_${diffVal}`];
        }
        const hasData = typeof rawChart === 'string' && /\S/.test(rawChart);
        if (hasData) {
            if (opt.dataset.hasData !== 'true') {
                opt.dataset.hasData = 'true';
            }
        } else if (opt.dataset.hasData !== undefined) {
            delete opt.dataset.hasData;
        }
    }
}

/**
 * 將秒數格式化為分:秒.百分秒，供時間顯示膠囊使用。
 * @param {number} sec
 * @returns {string}
 */
export function formatCapsuleTime(sec) {
    const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const m = Math.floor(s / 60);
    const rem = (s % 60).toFixed(2).padStart(5, '0');
    return `${String(m).padStart(2, '0')}:${rem}`;
}

let actionDropdownSeq = 0;

/**
 * 建立共用的按鈕觸發動作下拉選單。
 * 支援原生 Popover API、Invoker Commands 與 CSS Anchor Positioning，並於舊瀏覽器提供座標定位與鍵盤導覽備援。
 * @param {Object} options
 * @param {string} options.label - 觸發按鈕文字
 * @param {string} [options.buttonClass] - 觸發按鈕額外樣式類別
 * @param {Array<{ label: string, disabled?: boolean, onClick?: () => void }>} [options.items] - 選單項目
 * @param {string} [options.ariaLabel] - 觸發按鈕無障礙名稱
 */
export function createActionDropdown({
    label,
    buttonClass = 'popup-btn popup-btn-secondary',
    items = [],
    ariaLabel = '',
}) {
    actionDropdownSeq += 1;
    const idPrefix = `popup-action-dropdown-${actionDropdownSeq}`;
    const triggerId = `${idPrefix}-trigger`;
    const menuId = `${idPrefix}-menu`;

    const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
    const supportsInvoker = typeof HTMLButtonElement !== 'undefined' && 'commandForElement' in HTMLButtonElement.prototype;
    const supportsAnchor = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area: block-end');
    const supportsFocusGroup = 'focusGroup' in HTMLElement.prototype;

    const wrapper = buildEl('div', { className: 'popup-action-dropdown-wrap' });

    const triggerProps = {
        type: 'button',
        id: triggerId,
        className: `${buttonClass} popup-action-dropdown-trigger`.trim(),
        textContent: label,
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
    };
    if (ariaLabel) {
        triggerProps['aria-label'] = ariaLabel;
    }
    const trigger = buildEl('button', triggerProps);

    const menu = buildEl('div', {
        id: menuId,
        className: 'popup-action-dropdown-menu',
    });

    const list = buildEl('div', {
        className: 'popup-action-dropdown-list',
        'aria-labelledby': triggerId,
    });
    list.setAttribute('focusgroup', 'menu nomemory');
    if (!supportsFocusGroup) {
        list.setAttribute('role', 'menu');
    }

    let enterOnOpen = false;
    let pointerDownOnTrigger = false;
    let fallbackListenersBound = false;
    let outsideListenerBound = false;

    const getEnabledItems = () =>
        Array.from(list.querySelectorAll('.popup-action-dropdown-item')).filter((el) => !el.disabled);

    const focusFirstItem = () => {
        const first = getEnabledItems()[0];
        if (first) first.focus({ preventScroll: true });
    };

    const isOpen = () => {
        if (supportsPopover) {
            return menu.matches(':popover-open');
        }
        return menu.classList.contains('is-open');
    };

    const positionFallback = () => {
        if (!isOpen()) return;
        const margin = 8;
        const gap = 4;
        const triggerRect = trigger.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        const spaceBelow = vh - triggerRect.bottom - gap - margin;
        const spaceAbove = triggerRect.top - gap - margin;
        let top;
        if (menuRect.height <= spaceBelow || spaceBelow >= spaceAbove) {
            top = Math.min(vh - margin - menuRect.height, triggerRect.bottom + gap);
        } else {
            top = Math.max(margin, triggerRect.top - gap - menuRect.height);
        }

        const maxLeft = Math.max(margin, vw - margin - menuRect.width);
        const left = Math.min(maxLeft, Math.max(margin, triggerRect.left));

        menu.style.top = `${Math.round(top)}px`;
        menu.style.left = `${Math.round(left)}px`;
    };

    const bindFallbackPositionListeners = () => {
        if (fallbackListenersBound) return;
        fallbackListenersBound = true;
        window.addEventListener('resize', positionFallback);
        window.addEventListener('scroll', positionFallback, true);
    };

    const unbindFallbackPositionListeners = () => {
        if (!fallbackListenersBound) return;
        fallbackListenersBound = false;
        window.removeEventListener('resize', positionFallback);
        window.removeEventListener('scroll', positionFallback, true);
    };

    const onOutsidePointerDown = (event) => {
        if (!wrapper.contains(event.target)) {
            close();
        }
    };

    const bindOutsideListener = () => {
        if (outsideListenerBound) return;
        outsideListenerBound = true;
        document.addEventListener('pointerdown', onOutsidePointerDown, true);
    };

    const unbindOutsideListener = () => {
        if (!outsideListenerBound) return;
        outsideListenerBound = false;
        document.removeEventListener('pointerdown', onOutsidePointerDown, true);
    };

    const close = () => {
        if (supportsPopover) {
            if (isOpen()) {
                menu.hidePopover();
            }
            return;
        }
        menu.classList.remove('is-open');
        trigger.setAttribute('aria-expanded', 'false');
        unbindFallbackPositionListeners();
        unbindOutsideListener();
        enterOnOpen = false;
    };

    const openFallback = (fromKeyboard) => {
        menu.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        positionFallback();
        bindFallbackPositionListeners();
        bindOutsideListener();
        if (fromKeyboard) {
            focusFirstItem();
        }
    };

    for (const item of items) {
        const itemBtn = buildEl('button', {
            type: 'button',
            className: 'popup-action-dropdown-item',
            textContent: item.label,
            disabled: Boolean(item.disabled),
        });
        if (!supportsFocusGroup) {
            itemBtn.setAttribute('role', 'menuitem');
        }
        itemBtn.addEventListener('click', () => {
            close();
            if (typeof item.onClick === 'function') {
                item.onClick();
            }
        });
        list.appendChild(itemBtn);
    }

    menu.appendChild(list);
    wrapper.append(trigger, menu);

    const onTriggerPointerDown = () => {
        pointerDownOnTrigger = true;
    };
    const onTriggerPointerCancel = () => {
        pointerDownOnTrigger = false;
    };
    const onTriggerClick = () => {
        const fromKeyboard = !pointerDownOnTrigger;
        pointerDownOnTrigger = false;
        if (supportsPopover) {
            if (fromKeyboard && !isOpen()) {
                enterOnOpen = true;
            }
            return;
        }
        if (isOpen()) {
            close();
        } else {
            openFallback(fromKeyboard);
        }
    };
    const onTriggerKeydown = (event) => {
        if (event.key !== 'ArrowDown') return;
        event.preventDefault();
        if (isOpen()) {
            focusFirstItem();
            return;
        }
        if (supportsPopover) {
            enterOnOpen = true;
            trigger.click();
        } else {
            openFallback(true);
        }
    };

    const onListKeydown = (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
            trigger.focus({ preventScroll: true });
            return;
        }
        if (event.key === 'Tab') {
            close();
            return;
        }
        if (supportsFocusGroup) return;
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const enabled = getEnabledItems();
        if (enabled.length === 0) return;
        const current = enabled.indexOf(document.activeElement);
        let nextIndex = 0;
        if (event.key === 'Home') {
            nextIndex = 0;
        } else if (event.key === 'End') {
            nextIndex = enabled.length - 1;
        } else if (event.key === 'ArrowDown') {
            nextIndex = current < 0 ? 0 : (current + 1) % enabled.length;
        } else {
            nextIndex = current < 0 ? enabled.length - 1 : (current - 1 + enabled.length) % enabled.length;
        }
        event.preventDefault();
        event.stopPropagation();
        enabled[nextIndex].focus({ preventScroll: true });
    };

    const onMenuToggle = (event) => {
        if (event.newState === 'open') {
            trigger.setAttribute('aria-expanded', 'true');
            if (!supportsAnchor) {
                positionFallback();
                bindFallbackPositionListeners();
            }
            if (enterOnOpen) {
                enterOnOpen = false;
                focusFirstItem();
            }
        } else {
            trigger.setAttribute('aria-expanded', 'false');
            unbindFallbackPositionListeners();
            enterOnOpen = false;
        }
    };

    if (supportsPopover) {
        menu.setAttribute('popover', 'auto');
        if (supportsInvoker) {
            trigger.setAttribute('commandfor', menuId);
            trigger.setAttribute('command', 'toggle-popover');
        } else {
            trigger.setAttribute('popovertarget', menuId);
        }
        menu.addEventListener('toggle', onMenuToggle);
    }

    trigger.addEventListener('pointerdown', onTriggerPointerDown);
    trigger.addEventListener('pointercancel', onTriggerPointerCancel);
    trigger.addEventListener('click', onTriggerClick);
    trigger.addEventListener('keydown', onTriggerKeydown);
    list.addEventListener('keydown', onListKeydown);

    const destroy = () => {
        close();
        unbindFallbackPositionListeners();
        unbindOutsideListener();
        if (supportsPopover) {
            menu.removeEventListener('toggle', onMenuToggle);
        }
        trigger.removeEventListener('pointerdown', onTriggerPointerDown);
        trigger.removeEventListener('pointercancel', onTriggerPointerCancel);
        trigger.removeEventListener('click', onTriggerClick);
        trigger.removeEventListener('keydown', onTriggerKeydown);
        list.removeEventListener('keydown', onListKeydown);
    };

    return { wrapper, trigger, menu, close, destroy };
}
