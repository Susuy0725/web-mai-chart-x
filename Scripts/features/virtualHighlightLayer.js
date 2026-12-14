/**
 * 虛擬化語法高亮層 (VirtualHighlightLayer)
 *
 * 將 #highlight-layer 依換行切分為獨立的區塊 (<div class="hl-chunk">)：
 * - 視口範圍內的區塊套用完整語法高亮與錯誤/警告標記。
 * - 視口範圍外的區塊僅保留純文字 (0 個 <span> 節點)，既維持與 <textarea> 100% 一致的
 *   自動換行與捲動高度，又將 DOM 節點數量控制在數百個以內。
 * - 編輯時透過前後綴比對僅更新受影響的單一區塊，避免長譜面整份重建 innerHTML。
 * - 若出現單行極長文字（無換行），自動退回行內視口視窗化高亮。
 */

import {
    findBlockCommentRanges,
    getHighlightSlice,
    normalizeDiagnosticRanges,
} from '../helper.js';

const TARGET_CHUNK_LINES = 40;
const MAX_CHUNK_LINES = 80;
const VIEWPORT_BUFFER_PX = 400;
const DOWNGRADE_BUFFER_PX = 900;
const GIANT_CHUNK_CHAR_THRESHOLD = 6000;
const GIANT_WINDOW_PADDING_CHARS = 2400;
const GIANT_WINDOW_MAX_CHARS = 9000;
const GIANT_WINDOW_REUSE_MARGIN = 700;
const SPACER_BUFFER_LINES = 20;
const SPACER_REUSE_MARGIN_LINES = 8;
const NON_FIXED_ASCII_RE = /[^\x21-\x7E]/;

/**
 * 計算字串中的邏輯行數（\n 數量 + 1）。
 * @param {string} str
 * @returns {number}
 */
function countLines(str) {
    let lines = 1;
    let idx = -1;
    while ((idx = str.indexOf('\n', idx + 1)) !== -1) {
        lines++;
    }
    return lines;
}

/**
 * 將文字依 TARGET_CHUNK_LINES 切分為若干邏輯區塊描述符（不包含區塊間的分隔 \n）。
 * @param {string} sliceText
 * @param {number} baseOffset
 * @param {number} [targetLines=TARGET_CHUNK_LINES]
 * @returns {Array<{start:number,end:number,text:string,lineCount:number}>}
 */
export function splitTextIntoChunks(sliceText, baseOffset = 0, targetLines = TARGET_CHUNK_LINES) {
    const result = [];
    const len = sliceText.length;
    let chunkStart = 0;
    let linesInChunk = 1;
    let pos = 0;

    while (pos < len) {
        const nl = sliceText.indexOf('\n', pos);
        if (nl === -1) break;
        if (linesInChunk >= targetLines) {
            result.push({
                start: baseOffset + chunkStart,
                end: baseOffset + nl,
                text: sliceText.slice(chunkStart, nl),
                lineCount: linesInChunk,
            });
            chunkStart = nl + 1;
            linesInChunk = 1;
            pos = nl + 1;
        } else {
            linesInChunk++;
            pos = nl + 1;
        }
    }

    result.push({
        start: baseOffset + chunkStart,
        end: baseOffset + len,
        text: sliceText.slice(chunkStart),
        lineCount: linesInChunk,
    });

    return result;
}

/**
 * 取得全域有序區間列表在 [rangeStart, rangeEnd) 內的交集，並轉為相對於 rangeStart 的區域座標。
 * @param {Array<{start:number,end:number,level?:string}>} globalRanges
 * @param {number} rangeStart
 * @param {number} rangeEnd
 * @returns {Array<{start:number,end:number,level?:string}>}
 */
export function sliceRangesForWindow(globalRanges, rangeStart, rangeEnd) {
    if (!globalRanges || globalRanges.length === 0 || rangeStart >= rangeEnd) return [];
    // 二分搜尋第一個 end > rangeStart 的區間
    let lo = 0;
    let hi = globalRanges.length - 1;
    let firstIdx = globalRanges.length;
    while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (globalRanges[mid].end > rangeStart) {
            firstIdx = mid;
            hi = mid - 1;
        } else {
            lo = mid + 1;
        }
    }
    if (firstIdx >= globalRanges.length) return [];

    const out = [];
    for (let i = firstIdx; i < globalRanges.length; i++) {
        const r = globalRanges[i];
        if (r.start >= rangeEnd) break;
        const s = Math.max(rangeStart, r.start) - rangeStart;
        const e = Math.min(rangeEnd, r.end) - rangeStart;
        if (e > s) {
            if (r.level !== undefined) {
                out.push({ start: s, end: e, level: r.level });
            } else {
                out.push({ start: s, end: e });
            }
        }
    }
    return out;
}

function serializeRanges(ranges) {
    if (!ranges || ranges.length === 0) return '';
    let key = '';
    for (let i = 0; i < ranges.length; i++) {
        const r = ranges[i];
        key += r.level ? `${r.level[0]}${r.start}:${r.end};` : `${r.start}:${r.end};`;
    }
    return key;
}

/**
 * 尋找文字索引表中對應區域偏移量的 DOM 節點位置。
 * @param {Array<{node:Text,start:number,end:number}>} textIndex
 * @param {number} offset
 * @param {boolean} [isEnd=false]
 * @returns {{node:Text,offset:number}|null}
 */
function findLocalDomPos(textIndex, offset, isEnd = false) {
    if (!textIndex || textIndex.length === 0) return null;
    const clamped = Math.max(0, offset);
    let lo = 0;
    let hi = textIndex.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const entry = textIndex[mid];
        const hit = isEnd
            ? (clamped > entry.start && clamped <= entry.end)
            : (clamped >= entry.start && clamped < entry.end);
        if (hit) {
            return { node: entry.node, offset: clamped - entry.start };
        }
        if (clamped < entry.start || (isEnd && clamped === entry.start)) {
            hi = mid - 1;
        } else {
            lo = mid + 1;
        }
    }
    if (clamped >= textIndex[textIndex.length - 1].end) {
        const last = textIndex[textIndex.length - 1];
        return { node: last.node, offset: last.node.nodeValue.length };
    }
    return { node: textIndex[0].node, offset: 0 };
}

export class VirtualHighlightLayer {
    /**
     * @param {HTMLElement} container - #highlight-layer 元素
     * @param {HTMLTextAreaElement|null} [editorInput=null] - 對應的 #editor-input 元素（用於對齊捲動條後寬度與自我校驗）
     */
    constructor(container, editorInput = null) {
        this.container = container;
        this.editorInput = editorInput;
        this.text = '';
        this.chunks = [];
        this.highlightedChunks = new Set();
        this.diagnosticRanges = [];
        this.diagGlobalKey = '';
        this.blockCommentRanges = [];
        this.version = 0;
        this._cachedMetrics = null;
    }

    /**
     * 使快取的等寬折行排版指標失效（例如視窗縮放、面板寬度或字型變更時）。
     */
    invalidateMetrics() {
        this._cachedMetrics = null;
    }

    /**
     * 透過探針直接向瀏覽器排版引擎量測等寬 ASCII 單行的精準折行欄數 (cols)、行高 (lineH) 與字寬 (charW)。
     * 優先以 editorInput.clientWidth（已扣捲動條寬度）為準，並於單行整份文字時以 editorInput.scrollHeight 自我驗證，
     * 確保與 <textarea> 100% 0px 對齊；若不匹配則回傳 null 自動回退。
     * @param {number} [verifySingleLineLen=0]
     * @returns {{clientWidth:number,cols:number,lineH:number,charW:number,padLeft:number,padTop:number,forceSliceWidth:number}|null}
     * @private
     */
    _getMonospaceMetrics(verifySingleLineLen = 0) {
        const container = this.container;
        if (!container || typeof window === 'undefined' || typeof document === 'undefined' || typeof document.createRange !== 'function') {
            return null;
        }
        const refEl = (this.editorInput && this.editorInput.clientWidth > 0) ? this.editorInput : container;
        const clientW = refEl.clientWidth || 0;
        if (clientW <= 0) return null;
        if (this._cachedMetrics && this._cachedMetrics.clientWidth === clientW) {
            return this._cachedMetrics;
        }
        if (typeof window.getComputedStyle !== 'function') return null;

        const cs = window.getComputedStyle(refEl);
        const padLeft = parseFloat(cs.paddingLeft) || 0;
        const padRight = parseFloat(cs.paddingRight) || 0;
        const padTop = parseFloat(cs.paddingTop) || 0;
        const padBottom = parseFloat(cs.paddingBottom) || 0;
        const fontSize = parseFloat(cs.fontSize) || 14;
        const cssLineH = parseFloat(cs.lineHeight);
        const innerW = Math.max(1, clientW - padLeft - padRight);

        const probeLen = Math.max(64, Math.ceil(innerW / 4) + 32);
        const probe = document.createElement('div');
        probe.className = 'hl-chunk';
        probe.style.cssText = `position:absolute;top:0;left:${padLeft}px;width:${innerW}px;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;`;
        const textNode = document.createTextNode('0'.repeat(probeLen));
        probe.appendChild(textNode);

        let metrics = null;
        try {
            container.appendChild(probe);
            const range = document.createRange();
            range.setStart(textNode, 0);
            range.setEnd(textNode, 1);
            const r0List = range.getClientRects();
            const r0 = r0List && r0List.length > 0 ? r0List[0] : null;
            if (r0 && r0.width > 0 && r0.height > 0) {
                // 二分搜尋第一個換至第二行的字元索引 = Blink 實際每行容納欄數
                let lo = 1;
                let hi = probeLen - 1;
                let cols = -1;
                while (lo <= hi) {
                    const mid = (lo + hi) >>> 1;
                    range.setStart(textNode, mid);
                    range.setEnd(textNode, mid + 1);
                    const rmList = range.getClientRects();
                    const rm = rmList && rmList.length > 0 ? rmList[0] : null;
                    if (rm && rm.top > r0.top + 1) {
                        cols = mid;
                        hi = mid - 1;
                    } else {
                        lo = mid + 1;
                    }
                }
                if (cols >= 4 && cols < probeLen) {
                    range.setStart(textNode, 0);
                    range.setEnd(textNode, cols);
                    const line0Rects = range.getClientRects();
                    const line0Rect = line0Rects && line0Rects.length > 0 ? line0Rects[0] : null;
                    const charW = line0Rect && line0Rect.width > 0 ? (line0Rect.width / cols) : r0.width;

                    range.setStart(textNode, cols);
                    range.setEnd(textNode, cols + 1);
                    const r1List = range.getClientRects();
                    const r1 = r1List && r1List.length > 0 ? r1List[0] : null;
                    const measuredLineH = (r1 && r1.top > r0.top)
                        ? (r1.top - r0.top)
                        : (Number.isFinite(cssLineH) ? cssLineH : fontSize * 1.5);

                    // 若有對應的 editorInput 且整份文本為單一超長行，以實際 scrollHeight 自我校驗確保 0 誤差
                    let verifiedCols = cols;
                    if (
                        verifySingleLineLen > 0
                        && this.editorInput
                        && this.editorInput.scrollHeight > this.editorInput.clientHeight
                        && measuredLineH > 0
                    ) {
                        const actualLines = Math.round((this.editorInput.scrollHeight - padTop - padBottom) / measuredLineH);
                        if (actualLines > 0) {
                            const candidates = [cols, cols - 1, cols + 1];
                            let matched = -1;
                            for (const c of candidates) {
                                if (c >= 4 && Math.abs(Math.ceil(verifySingleLineLen / c) - actualLines) <= 1) {
                                    matched = c;
                                    break;
                                }
                            }
                            verifiedCols = matched;
                        }
                    }

                    if (verifiedCols >= 4 && charW > 0 && measuredLineH > 0) {
                        metrics = {
                            clientWidth: clientW,
                            cols: verifiedCols,
                            lineH: measuredLineH,
                            charW,
                            padLeft,
                            padTop,
                            forceSliceWidth: verifiedCols !== cols ? (verifiedCols * charW + 0.5) : 0,
                        };
                    }
                }
            }
        } catch {
            metrics = null;
        } finally {
            probe.remove();
        }

        if (metrics) {
            this._cachedMetrics = metrics;
        }
        return metrics;
    }

    /**
     * @returns {number}
     */
    get textLength() {
        return this.text.length;
    }

    /**
     * 建立一個區塊物件與對應的 <div class="hl-chunk"> 節點（預設純文字渲染）。
     * @param {{start:number,end:number,text:string,lineCount:number}} desc
     * @private
     */
    _createChunk(desc) {
        const el = document.createElement('div');
        el.className = 'hl-chunk';
        const chunk = {
            el,
            start: desc.start,
            end: desc.end,
            text: desc.text,
            lineCount: desc.lineCount,
            mode: 'plain',
            diagKey: '',
            bcKey: '',
            windowStart: 0,
            windowEnd: 0,
            isPureFixedAscii: null,
            spacerCols: 0,
            spacerLineH: 0,
            spacerFirstLine: 0,
            spacerLastLine: 0,
            spacerMetrics: null,
            _topSpacer: null,
            _sliceEl: null,
            _bottomSpacer: null,
            textIndex: null,
        };
        if (desc.lineCount === 1 && desc.text.length > GIANT_CHUNK_CHAR_THRESHOLD) {
            // 超長純 ASCII 單行避免一開始就把數百萬字寫進 DOM
            chunk.isPureFixedAscii = !NON_FIXED_ASCII_RE.test(desc.text);
            if (chunk.isPureFixedAscii) {
                const verifyLen = (desc.start === 0 && desc.end === desc.text.length) ? desc.text.length : 0;
                const metrics = this._getMonospaceMetrics(verifyLen);
                if (metrics) {
                    const totalLines = Math.max(1, Math.ceil(desc.text.length / metrics.cols));
                    this._ensureSpacerElements(chunk);
                    chunk._topSpacer.style.height = `${totalLines * metrics.lineH}px`;
                    chunk._sliceEl.textContent = '';
                    chunk._bottomSpacer.style.height = '0px';
                    chunk.mode = 'spacer';
                    chunk.spacerCols = metrics.cols;
                    chunk.spacerLineH = metrics.lineH;
                    chunk.spacerFirstLine = 0;
                    chunk.spacerLastLine = 0;
                    chunk.spacerMetrics = metrics;
                    return chunk;
                }
            }
        }
        this._renderChunkPlain(chunk);
        return chunk;
    }

    /**
     * 確保超長單行虛擬化區塊具備上佔位、可見切片、下佔位三個穩定子元素。
     * @param {Object} chunk
     * @private
     */
    _ensureSpacerElements(chunk) {
        if (chunk._topSpacer && chunk._sliceEl && chunk._bottomSpacer && chunk._topSpacer.parentNode === chunk.el) {
            return;
        }
        const topSpacer = document.createElement('div');
        topSpacer.className = 'hl-spacer';
        const sliceEl = document.createElement('div');
        sliceEl.className = 'hl-giant-slice';
        const bottomSpacer = document.createElement('div');
        bottomSpacer.className = 'hl-spacer';
        chunk.el.textContent = '';
        chunk.el.appendChild(topSpacer);
        chunk.el.appendChild(sliceEl);
        chunk.el.appendChild(bottomSpacer);
        chunk._topSpacer = topSpacer;
        chunk._sliceEl = sliceEl;
        chunk._bottomSpacer = bottomSpacer;
    }

    /**
     * 以佔位區塊虛擬化渲染超長等寬純 ASCII 單行（DOM 永遠只保留約 60 視覺行，徹底免除百萬字 DOM 排版）。
     * @private
     */
    _renderChunkSpacer(chunk, metrics, scrollTop, viewH, diagKey, bcKey, force) {
        const { cols, lineH } = metrics;
        const text = chunk.text;
        const len = text.length;
        const totalLines = Math.max(1, Math.ceil(len / cols));
        const chunkTop = chunk.el.offsetTop || 0;
        const relTop = Math.max(0, scrollTop - chunkTop);
        const relBottom = Math.max(relTop, scrollTop + viewH - chunkTop);
        const visFirstLine = Math.max(0, Math.floor(relTop / lineH));
        const visLastLine = Math.min(totalLines, Math.ceil(relBottom / lineH));

        const canReuseStart = chunk.spacerFirstLine === 0 || (visFirstLine - chunk.spacerFirstLine >= SPACER_REUSE_MARGIN_LINES);
        const canReuseEnd = chunk.spacerLastLine === totalLines || (chunk.spacerLastLine - visLastLine >= SPACER_REUSE_MARGIN_LINES);
        if (
            !force
            && chunk.mode === 'spacer'
            && chunk.spacerCols === cols
            && chunk.spacerLineH === lineH
            && chunk.spacerLastLine > chunk.spacerFirstLine
            && chunk.diagKey === diagKey
            && chunk.bcKey === bcKey
            && visFirstLine >= chunk.spacerFirstLine
            && visLastLine <= chunk.spacerLastLine
            && canReuseStart
            && canReuseEnd
        ) {
            return;
        }

        const firstLine = Math.max(0, visFirstLine - SPACER_BUFFER_LINES);
        const lastLine = Math.min(totalLines, visLastLine + SPACER_BUFFER_LINES);
        const sliceStart = firstLine * cols;
        const sliceEnd = Math.min(len, lastLine * cols);
        const sliceGlobalStart = chunk.start + sliceStart;
        const sliceGlobalEnd = chunk.start + sliceEnd;

        const winDiags = sliceRangesForWindow(this.diagnosticRanges, sliceGlobalStart, sliceGlobalEnd);
        const winBCs = sliceRangesForWindow(this.blockCommentRanges, sliceGlobalStart, sliceGlobalEnd);

        this._ensureSpacerElements(chunk);
        chunk._topSpacer.style.height = `${firstLine * lineH}px`;
        chunk._sliceEl.style.width = metrics.forceSliceWidth ? `${metrics.forceSliceWidth}px` : '';
        chunk._sliceEl.innerHTML = getHighlightSlice(text.slice(sliceStart, sliceEnd), winDiags, winBCs);
        chunk._bottomSpacer.style.height = `${Math.max(0, totalLines - lastLine) * lineH}px`;

        chunk.mode = 'spacer';
        chunk.diagKey = diagKey;
        chunk.bcKey = bcKey;
        chunk.windowStart = sliceStart;
        chunk.windowEnd = sliceEnd;
        chunk.spacerCols = cols;
        chunk.spacerLineH = lineH;
        chunk.spacerFirstLine = firstLine;
        chunk.spacerLastLine = lastLine;
        chunk.spacerMetrics = metrics;
        chunk.textIndex = null;
        this.highlightedChunks.add(chunk);
    }

    /**
     * 將區塊渲染為純文字（0 個 <span> 節點），並在空行或尾端換行時補上 <br> 以對齊高度。
     * @param {Object} chunk
     * @private
     */
    _renderChunkPlain(chunk) {
        const { el, text } = chunk;
        // 若是超長純 ASCII 單行且已有等寬指標，降級時保留空佔位高度，避免把百萬字寫入 DOM
        if (chunk.lineCount === 1 && text.length > GIANT_CHUNK_CHAR_THRESHOLD) {
            if (chunk.isPureFixedAscii === null) {
                chunk.isPureFixedAscii = !NON_FIXED_ASCII_RE.test(text);
            }
            if (chunk.isPureFixedAscii) {
                const verifyLen = this.chunks.length === 1 ? text.length : 0;
                const metrics = this._getMonospaceMetrics(verifyLen);
                if (metrics) {
                    const totalLines = Math.max(1, Math.ceil(text.length / metrics.cols));
                    this._ensureSpacerElements(chunk);
                    chunk._topSpacer.style.height = `${totalLines * metrics.lineH}px`;
                    chunk._sliceEl.textContent = '';
                    chunk._bottomSpacer.style.height = '0px';
                    chunk.mode = 'spacer';
                    chunk.diagKey = '';
                    chunk.bcKey = '';
                    chunk.windowStart = 0;
                    chunk.windowEnd = 0;
                    chunk.spacerCols = metrics.cols;
                    chunk.spacerLineH = metrics.lineH;
                    chunk.spacerFirstLine = 0;
                    chunk.spacerLastLine = 0;
                    chunk.spacerMetrics = metrics;
                    chunk.textIndex = null;
                    this.highlightedChunks.delete(chunk);
                    return;
                }
            }
        }
        chunk._topSpacer = null;
        chunk._sliceEl = null;
        chunk._bottomSpacer = null;
        el.textContent = text;
        if (text.length === 0 || text.charCodeAt(text.length - 1) === 10) {
            el.appendChild(document.createElement('br'));
        }
        chunk.mode = 'plain';
        chunk.diagKey = '';
        chunk.bcKey = '';
        chunk.windowStart = 0;
        chunk.windowEnd = 0;
        chunk.spacerFirstLine = 0;
        chunk.spacerLastLine = 0;
        chunk.spacerMetrics = null;
        chunk.textIndex = null;
        this.highlightedChunks.delete(chunk);
    }

    /**
     * 將區塊渲染為完整語法高亮 HTML，或於極長單行時渲染行內視口視窗化高亮。
     * @param {Object} chunk
     * @param {number} scrollTop
     * @param {number} viewH
     * @param {boolean} [force=false]
     * @private
     */
    _renderChunkHighlighted(chunk, scrollTop, viewH, force = false) {
        const localDiags = sliceRangesForWindow(this.diagnosticRanges, chunk.start, chunk.end);
        const localBCs = sliceRangesForWindow(this.blockCommentRanges, chunk.start, chunk.end);
        const diagKey = serializeRanges(localDiags);
        const bcKey = serializeRanges(localBCs);

        // 極長單行（無換行或單區塊超過門檻）：優先使用等寬佔位虛擬化（0 百萬字 DOM），其次回退行內視窗化
        if (chunk.text.length > GIANT_CHUNK_CHAR_THRESHOLD) {
            if (chunk.lineCount === 1) {
                if (chunk.isPureFixedAscii === null) {
                    chunk.isPureFixedAscii = !NON_FIXED_ASCII_RE.test(chunk.text);
                }
                if (chunk.isPureFixedAscii) {
                    const verifyLen = this.chunks.length === 1 ? chunk.text.length : 0;
                    const metrics = this._getMonospaceMetrics(verifyLen);
                    if (metrics) {
                        this._renderChunkSpacer(chunk, metrics, scrollTop, viewH, diagKey, bcKey, force);
                        return;
                    }
                }
            }
            const { visStart, visEnd, winStart, winEnd } = this._computeGiantWindow(chunk, scrollTop, viewH);
            const canReuseStart = chunk.windowStart === 0 || (visStart - chunk.windowStart >= GIANT_WINDOW_REUSE_MARGIN);
            const canReuseEnd = chunk.windowEnd === chunk.text.length || (chunk.windowEnd - visEnd >= GIANT_WINDOW_REUSE_MARGIN);
            if (
                !force
                && chunk.mode === 'windowed'
                && chunk.diagKey === diagKey
                && chunk.bcKey === bcKey
                && visStart >= chunk.windowStart
                && visEnd <= chunk.windowEnd
                && canReuseStart
                && canReuseEnd
            ) {
                return;
            }
            this._renderChunkWindowed(chunk, winStart, winEnd, diagKey, bcKey);
            return;
        }

        if (!force && chunk.mode === 'highlighted' && chunk.diagKey === diagKey && chunk.bcKey === bcKey) {
            return;
        }

        const { el, text } = chunk;
        const html = getHighlightSlice(text, localDiags, localBCs);
        const needsBr = text.length === 0 || text.charCodeAt(text.length - 1) === 10;
        el.innerHTML = needsBr ? `${html}<br>` : html;
        chunk.mode = 'highlighted';
        chunk.diagKey = diagKey;
        chunk.bcKey = bcKey;
        chunk.windowStart = 0;
        chunk.windowEnd = text.length;
        chunk.textIndex = null;
        this.highlightedChunks.add(chunk);
    }

    /**
     * 估算超長區塊的可見字元範圍 [visStart, visEnd] 與含緩衝的高亮視窗 [winStart, winEnd]。
     * @private
     */
    _computeGiantWindow(chunk, scrollTop, viewH) {
        const len = chunk.text.length;
        const elTop = chunk.el.offsetTop || 0;
        const elH = chunk.el.offsetHeight || 0;
        if (elH <= 0 || viewH <= 0) {
            const cap = Math.min(len, GIANT_WINDOW_MAX_CHARS);
            return { visStart: 0, visEnd: Math.min(len, GIANT_WINDOW_PADDING_CHARS), winStart: 0, winEnd: cap };
        }
        const relTop = Math.max(0, Math.min(elH, scrollTop - elTop));
        const relBottom = Math.max(relTop, Math.min(elH, scrollTop + viewH - elTop));
        const ratioStart = relTop / elH;
        const ratioEnd = relBottom / elH;

        const visStart = Math.max(0, Math.floor(ratioStart * len));
        const visEnd = Math.min(len, Math.ceil(ratioEnd * len));

        let winStart = Math.max(0, visStart - GIANT_WINDOW_PADDING_CHARS);
        let winEnd = Math.min(len, visEnd + GIANT_WINDOW_PADDING_CHARS);
        if (winEnd - winStart > GIANT_WINDOW_MAX_CHARS) {
            const mid = Math.floor((visStart + visEnd) * 0.5);
            const half = Math.floor(GIANT_WINDOW_MAX_CHARS * 0.5);
            winStart = Math.max(0, mid - half);
            winEnd = Math.min(len, winStart + GIANT_WINDOW_MAX_CHARS);
        }
        return { visStart, visEnd, winStart, winEnd };
    }

    /**
     * 對超長單區塊採用 3 段式渲染：純文字前綴 + 高亮 <span> 視窗 + 純文字後綴。
     * @private
     */
    _renderChunkWindowed(chunk, winStart, winEnd, diagKey, bcKey) {
        const { el, text } = chunk;
        const winGlobalStart = chunk.start + winStart;
        const winGlobalEnd = chunk.start + winEnd;
        const winDiags = sliceRangesForWindow(this.diagnosticRanges, winGlobalStart, winGlobalEnd);
        const winBCs = sliceRangesForWindow(this.blockCommentRanges, winGlobalStart, winGlobalEnd);

        const frag = document.createDocumentFragment();
        if (winStart > 0) {
            frag.appendChild(document.createTextNode(text.slice(0, winStart)));
        }
        if (winEnd > winStart) {
            const span = document.createElement('span');
            span.className = 'hl-window';
            span.innerHTML = getHighlightSlice(text.slice(winStart, winEnd), winDiags, winBCs);
            frag.appendChild(span);
        }
        if (winEnd < text.length) {
            frag.appendChild(document.createTextNode(text.slice(winEnd)));
        }
        if (text.length === 0 || text.charCodeAt(text.length - 1) === 10) {
            frag.appendChild(document.createElement('br'));
        }

        el.textContent = '';
        el.appendChild(frag);
        chunk.mode = 'windowed';
        chunk.diagKey = diagKey;
        chunk.bcKey = bcKey;
        chunk.windowStart = winStart;
        chunk.windowEnd = winEnd;
        chunk.textIndex = null;
        this.highlightedChunks.add(chunk);
    }

    /**
     * 更新全文內容與診斷範圍；透過前後綴差異只局部更新受影響區塊。
     * @param {string} rawText
     * @param {Array} [diagnosticRanges=[]]
     * @returns {{ textChanged: boolean, changed: boolean }}
     */
    update(rawText, diagnosticRanges = []) {
        const text = typeof rawText === 'string' ? rawText : '';
        const normalizedDiags = normalizeDiagnosticRanges(text.length, diagnosticRanges);
        const diagGlobalKey = serializeRanges(normalizedDiags);
        const textChanged = text !== this.text;

        if (!textChanged && diagGlobalKey === this.diagGlobalKey) {
            return { textChanged: false, changed: false };
        }

        this.diagnosticRanges = normalizedDiags;
        this.diagGlobalKey = diagGlobalKey;

        if (!this.container) {
            this.text = text;
            this.version++;
            return { textChanged, changed: true };
        }

        if (text.length === 0) {
            this.container.textContent = '';
            this.chunks = [];
            this.highlightedChunks.clear();
            this.blockCommentRanges = [];
            this.text = '';
            this.version++;
            return { textChanged, changed: true };
        }

        if (!textChanged) {
            // 僅診斷標記變更：只重繪已高亮且受影響的區塊，不觸碰其餘 DOM
            const scrollTop = this.container.scrollTop || 0;
            const viewH = this.container.clientHeight || 600;
            for (const chunk of this.highlightedChunks) {
                this._renderChunkHighlighted(chunk, scrollTop, viewH, false);
            }
            this.version++;
            return { textChanged: false, changed: true };
        }

        const prevText = this.text;
        this.blockCommentRanges = findBlockCommentRanges(text);

        if (this.chunks.length === 0) {
            const descs = splitTextIntoChunks(text, 0, TARGET_CHUNK_LINES);
            const frag = document.createDocumentFragment();
            const newChunks = new Array(descs.length);
            for (let i = 0; i < descs.length; i++) {
                const c = this._createChunk(descs[i]);
                newChunks[i] = c;
                frag.appendChild(c.el);
            }
            this.container.textContent = '';
            this.container.appendChild(frag);
            this.chunks = newChunks;
            this.highlightedChunks.clear();
            this.text = text;
            this.version++;
            this.refreshViewport();
            return { textChanged: true, changed: true };
        }

        // 計算最長公共前綴與後綴，精準鎖定受影響區塊範圍
        const oldLen = prevText.length;
        const newLen = text.length;
        const minLen = Math.min(oldLen, newLen);
        let prefixLen = 0;
        while (prefixLen < minLen && prevText.charCodeAt(prefixLen) === text.charCodeAt(prefixLen)) {
            prefixLen++;
        }
        let suffixLen = 0;
        const maxSuffix = minLen - prefixLen;
        while (
            suffixLen < maxSuffix
            && prevText.charCodeAt(oldLen - 1 - suffixLen) === text.charCodeAt(newLen - 1 - suffixLen)
        ) {
            suffixLen++;
        }

        const oldEditStart = prefixLen;
        const oldEditEnd = oldLen - suffixLen;
        const delta = newLen - oldLen;

        // 找出第一個可能受影響的區塊（含尾端分隔 \n 可能被刪改的情況）
        let startIdx = this._findChunkIndexForOffset(oldEditStart);
        while (startIdx > 0 && this.chunks[startIdx - 1].end >= oldEditStart) {
            startIdx--;
        }
        // 找出最後一個可能受影響的區塊（含開頭前一個 \n 可能被刪改的情況）
        let endIdx = this._findChunkIndexForOffset(oldEditEnd);
        while (endIdx + 1 < this.chunks.length && this.chunks[endIdx + 1].start <= oldEditEnd) {
            endIdx++;
        }
        if (endIdx < startIdx) endIdx = startIdx;

        const sliceStart = this.chunks[startIdx].start;
        const sliceEnd = this.chunks[endIdx].end + delta;
        const sliceText = text.slice(sliceStart, sliceEnd);
        const sliceLineCount = countLines(sliceText);

        this.text = text;
        const scrollTop = this.container.scrollTop || 0;
        const viewH = this.container.clientHeight || 600;

        if (startIdx === endIdx && sliceLineCount <= MAX_CHUNK_LINES) {
            // 單區塊就地更新（一般打字與按 Enter 都會命中此快速路徑）
            const chunk = this.chunks[startIdx];
            const prevPureAscii = chunk.isPureFixedAscii;
            chunk.end = sliceEnd;
            chunk.text = sliceText;
            chunk.lineCount = sliceLineCount;
            if (prevPureAscii === true && sliceLineCount === 1) {
                const insertedEnd = oldEditEnd + delta;
                const insertedText = insertedEnd > oldEditStart ? text.slice(oldEditStart, insertedEnd) : '';
                chunk.isPureFixedAscii = !NON_FIXED_ASCII_RE.test(insertedText);
            } else {
                chunk.isPureFixedAscii = null;
            }
            chunk.textIndex = null;

            if (delta !== 0) {
                for (let i = startIdx + 1; i < this.chunks.length; i++) {
                    this.chunks[i].start += delta;
                    this.chunks[i].end += delta;
                }
            }

            if (chunk.mode !== 'plain') {
                this._renderChunkHighlighted(chunk, scrollTop, viewH, true);
            } else {
                this._renderChunkPlain(chunk);
            }
        } else {
            // 跨區塊修改、大量貼上或單區塊超過上限：僅重建受影響區塊範圍
            const descs = splitTextIntoChunks(sliceText, sliceStart, TARGET_CHUNK_LINES);
            const frag = document.createDocumentFragment();
            const replacement = new Array(descs.length);
            for (let i = 0; i < descs.length; i++) {
                const c = this._createChunk(descs[i]);
                replacement[i] = c;
                frag.appendChild(c.el);
            }

            const anchorNode = this.chunks[endIdx].el.nextSibling;
            for (let i = startIdx; i <= endIdx; i++) {
                const oldChunk = this.chunks[i];
                this.highlightedChunks.delete(oldChunk);
                oldChunk.el.remove();
            }
            this.container.insertBefore(frag, anchorNode);

            this.chunks.splice(startIdx, endIdx - startIdx + 1, ...replacement);

            if (delta !== 0) {
                for (let i = startIdx + replacement.length; i < this.chunks.length; i++) {
                    this.chunks[i].start += delta;
                    this.chunks[i].end += delta;
                }
            }
        }

        // 若多行註解 (|* ... *|) 或診斷位移影響到其他已高亮區塊，同步更新這些區塊
        for (const chunk of this.highlightedChunks) {
            this._renderChunkHighlighted(chunk, scrollTop, viewH, false);
        }

        this.version++;
        this.refreshViewport(scrollTop, viewH);
        return { textChanged: true, changed: true };
    }

    /**
     * 依據目前捲動位置更新可視區內區塊的高亮狀態，並將遠離視口的區塊降級回純文字。
     * @param {number} [explicitScrollTop]
     * @param {number} [explicitViewH]
     */
    refreshViewport(explicitScrollTop, explicitViewH) {
        if (!this.container || this.chunks.length === 0) return;

        const scrollTop = typeof explicitScrollTop === 'number' ? explicitScrollTop : (this.container.scrollTop || 0);
        const viewH = typeof explicitViewH === 'number' ? explicitViewH : (this.container.clientHeight || 0);
        const effectiveViewH = viewH > 0 ? viewH : 600;

        const topBound = Math.max(0, scrollTop - VIEWPORT_BUFFER_PX);
        const bottomBound = scrollTop + effectiveViewH + VIEWPORT_BUFFER_PX;
        const keepTop = Math.max(0, scrollTop - DOWNGRADE_BUFFER_PX);
        const keepBottom = scrollTop + effectiveViewH + DOWNGRADE_BUFFER_PX;

        // 二分搜尋第一個底緣 >= topBound 的區塊（僅約 log2(N) 次 offsetTop 讀取）
        let lo = 0;
        let hi = this.chunks.length - 1;
        let firstVis = this.chunks.length;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const el = this.chunks[mid].el;
            const elBottom = el.offsetTop + el.offsetHeight;
            if (elBottom >= topBound) {
                firstVis = mid;
                hi = mid - 1;
            } else {
                lo = mid + 1;
            }
        }
        if (firstVis >= this.chunks.length) {
            firstVis = this.chunks.length - 1;
        }

        // 升級可視區與緩衝區內的區塊
        for (let i = firstVis; i < this.chunks.length; i++) {
            const chunk = this.chunks[i];
            if (i > firstVis && chunk.el.offsetTop > bottomBound) break;
            this._renderChunkHighlighted(chunk, scrollTop, effectiveViewH, false);
        }

        // 將遠離視口超過遲滯門檻的區塊降級為純文字，釋放 <span> DOM 節點
        if (this.highlightedChunks.size > 0) {
            for (const chunk of Array.from(this.highlightedChunks)) {
                const el = chunk.el;
                const top = el.offsetTop;
                const bottom = top + el.offsetHeight;
                if (bottom < keepTop || top > keepBottom) {
                    this._renderChunkPlain(chunk);
                }
            }
        }
    }

    /**
     * 二分搜尋全域字元偏移量所屬的區塊索引。
     * @param {number} offset
     * @returns {number}
     * @private
     */
    _findChunkIndexForOffset(offset) {
        const len = this.chunks.length;
        if (len === 0) return -1;
        let lo = 0;
        let hi = len - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const c = this.chunks[mid];
            if (offset < c.start) {
                hi = mid - 1;
            } else if (offset > c.end) {
                lo = mid + 1;
            } else {
                return mid;
            }
        }
        if (lo >= len) return len - 1;
        return Math.max(0, lo);
    }

    /**
     * 延遲建立單一區塊內的 Text Node 偏移索引（純文字區塊 O(1)，高亮區塊僅走訪該 40 行）。
     * @param {Object} chunk
     * @returns {Array<{node:Text,start:number,end:number}>}
     * @private
     */
    _ensureChunkTextIndex(chunk) {
        if (chunk.textIndex !== null) return chunk.textIndex;
        const index = [];
        if (chunk.mode === 'plain') {
            const first = chunk.el.firstChild;
            if (first && first.nodeType === 3 && first.nodeValue.length > 0) {
                index.push({ node: first, start: 0, end: first.nodeValue.length });
            }
            chunk.textIndex = index;
            return index;
        }
        const rootEl = (chunk.mode === 'spacer' && chunk._sliceEl) ? chunk._sliceEl : chunk.el;
        const baseAcc = chunk.mode === 'spacer' ? chunk.windowStart : 0;
        if (typeof document !== 'undefined' && rootEl) {
            let acc = baseAcc;
            const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
            let tNode;
            while ((tNode = walker.nextNode())) {
                const nLen = tNode.nodeValue.length;
                if (nLen > 0) {
                    index.push({ node: tNode, start: acc, end: acc + nLen });
                    acc += nLen;
                }
            }
        }
        chunk.textIndex = index;
        return index;
    }

    /**
     * 針對等寬佔位虛擬化區塊以 O(1) 純數學計算內容座標矩形，完全免去百萬字 Range.getClientRects() 成本。
     * 若目標範圍不屬於佔位虛擬化區塊，回傳 null 以交由呼叫端走一般 Range 量測。
     * @param {number} startOffset
     * @param {number} endOffset
     * @param {number} [padX=2]
     * @returns {Array<{x:number,y:number,w:number,h:number}>|null}
     */
    measureVirtualContentRects(startOffset, endOffset, padX = 2) {
        if (this.chunks.length === 0 || startOffset >= endOffset) return null;
        const clampedStart = Math.max(0, Math.min(this.text.length, startOffset));
        const clampedEnd = Math.max(clampedStart, Math.min(this.text.length, endOffset));
        if (clampedStart >= clampedEnd) return null;

        const idx = this._findChunkIndexForOffset(clampedStart);
        const chunk = this.chunks[idx];
        if (!chunk || chunk.mode !== 'spacer' || !chunk.spacerMetrics || clampedEnd > chunk.end) {
            return null;
        }

        const { cols, lineH, charW, padLeft } = chunk.spacerMetrics;
        const baseY = chunk.el.offsetTop || chunk.spacerMetrics.padTop || 0;
        const localStart = clampedStart - chunk.start;
        const localEnd = clampedEnd - chunk.start;

        let startRow = Math.floor(localStart / cols);
        const startCol = localStart % cols;
        let endRow = Math.floor((localEnd - 1) / cols);
        const endCol = ((localEnd - 1) % cols) + 1;

        // 若選取範圍橫跨上百行（例如全選數百萬字），僅生成視口附近的可見行矩形
        if (endRow - startRow > 200 && this.container) {
            const scrollTop = this.container.scrollTop || 0;
            const viewH = this.container.clientHeight || 800;
            const visStart = Math.max(startRow, Math.floor((scrollTop - baseY) / lineH) - 10);
            const visEnd = Math.min(endRow, Math.ceil((scrollTop + viewH - baseY) / lineH) + 10);
            const rects = [];
            for (let r = visStart; r <= visEnd; r++) {
                const c0 = r === startRow ? startCol : 0;
                const c1 = r === endRow ? endCol : cols;
                rects.push({
                    x: Math.max(0, padLeft + c0 * charW - padX),
                    y: baseY + r * lineH,
                    w: (c1 - c0) * charW + padX * 2,
                    h: lineH,
                });
            }
            return rects;
        }

        const rects = [];
        for (let r = startRow; r <= endRow; r++) {
            const c0 = r === startRow ? startCol : 0;
            const c1 = r === endRow ? endCol : cols;
            rects.push({
                x: Math.max(0, padLeft + c0 * charW - padX),
                y: baseY + r * lineH,
                w: (c1 - c0) * charW + padX * 2,
                h: lineH,
            });
        }
        return rects;
    }

    /**
     * 將全域字元偏移量映射為 DOM 節點與內部偏移，供 Range.getClientRects() 精準測量。
     * @param {number} offset
     * @param {boolean} [isEnd=false]
     * @returns {{node:Node,offset:number}|null}
     */
    findDomPos(offset, isEnd = false) {
        if (this.chunks.length === 0) return null;
        const clamped = Math.max(0, Math.min(this.text.length, offset));
        const idx = this._findChunkIndexForOffset(clamped);
        const chunk = this.chunks[idx];
        const localOffset = Math.max(0, Math.min(chunk.text.length, clamped - chunk.start));
        if (chunk.mode === 'spacer') {
            if (localOffset < chunk.windowStart || localOffset > chunk.windowEnd || chunk.windowEnd <= chunk.windowStart) {
                return null;
            }
        }
        const textIndex = this._ensureChunkTextIndex(chunk);
        if (textIndex.length === 0) {
            return { node: chunk.el, offset: isEnd ? chunk.el.childNodes.length : 0 };
        }
        return findLocalDomPos(textIndex, localOffset, isEnd);
    }
}
