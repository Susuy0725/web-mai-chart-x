/**
 * formatter.js
 * 
 * Simai 譜面格式化與分拍優化核心模組 (Format Document)
 * 能夠將碎片化的切分標籤 (例如 {16}5,{48},{24},{24},{48}4...)
 * 自動推導並優化重構為整潔、簡約的最優分拍 (例如 {12}1,,2b,,,...)
 */

import { detectDivisionBefore } from './subdivision.js';

const TICKS = 80640; // 80640 ticks (2^8 * 3^2 * 5 * 7) 可精準整除 1, 2, 4, 8, 16, 32, 64, 12, 24, 48, 96, 5, 10, 20, 40, 7, 14, 28, 56, 9, 18 等連音分拍
const STANDARD_DIVISIONS = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 3, 6, 5, 10, 20, 7, 14, 28, 56, 9, 18, 36, 40];

function isExactDivision(div) {
    return typeof div === 'number' && Number.isFinite(div) && div > 0 && Number.isInteger(TICKS / div);
}

/**
 * 將文字解析為 Simai Token 串流
 * @param {string} text 
 * @returns {Array<{ type: string, value: string, num?: number }>}
 */
export function parseTokens(text) {
    if (!text || typeof text !== 'string') return [];
    const tokens = [];
    let i = 0;
    const len = text.length;

    while (i < len) {
        // 1. 單行註解: || ...
        if (text[i] === '|' && text[i + 1] === '|') {
            let end = text.indexOf('\n', i + 2);
            if (end === -1) end = len;
            tokens.push({ type: 'comment', value: text.slice(i, end) });
            i = end;
            continue;
        }

        // 2. 區塊註解: /* ... */ 或 |* ... *|
        if ((text[i] === '/' && text[i + 1] === '*') || (text[i] === '|' && text[i + 1] === '*')) {
            const closeMarker = text[i] === '/' ? '*/' : '*|';
            let end = text.indexOf(closeMarker, i + 2);
            if (end === -1) end = len;
            else end += 2;
            tokens.push({ type: 'comment', value: text.slice(i, end) });
            i = end;
            continue;
        }

        // 3. BPM 變更: (bpm)
        if (text[i] === '(') {
            let end = text.indexOf(')', i + 1);
            if (end === -1) end = len;
            else end += 1;
            tokens.push({ type: 'bpm', value: text.slice(i, end) });
            i = end;
            continue;
        }

        // 4. 分拍標籤: {div}（注意排除 {#sec} 絕對秒數等非標準分拍，設為 NaN 以原樣保留）
        if (text[i] === '{') {
            let end = text.indexOf('}', i + 1);
            if (end === -1) end = len;
            else end += 1;
            const inner = (end > i + 1 && text[end - 1] === '}') ? text.slice(i + 1, end - 1).trim() : '';
            const num = /^\d+(?:\.\d+)?$/.test(inner) ? parseFloat(inner) : NaN;
            tokens.push({ type: 'div', value: text.slice(i, end), num });
            i = end;
            continue;
        }

        // 5. 逗號: ,
        if (text[i] === ',') {
            tokens.push({ type: 'comma', value: ',' });
            i++;
            continue;
        }

        // 6. 空白 / 換行
        if (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n') {
            let end = i + 1;
            while (end < len && (text[end] === ' ' || text[end] === '\t' || text[end] === '\r' || text[end] === '\n')) {
                end++;
            }
            tokens.push({ type: 'whitespace', value: text.slice(i, end) });
            i = end;
            continue;
        }

        // 7. 音符內容 (保護 [...] 時值參數括號與 <HS*...>/<SIZE*(x,y)>/<COLOR*...> 屬性標籤)
        let end = i;
        while (end < len) {
            if (text[end] === '[') {
                const bend = text.indexOf(']', end + 1);
                const nextNewline = text.indexOf('\n', end + 1);
                // 確保中括號在同行內閉合，避免未閉合中括號吞噬後續音符
                if (bend !== -1 && (nextNewline === -1 || bend < nextNewline)) {
                    end = bend + 1;
                    continue;
                }
            }
            if (text[end] === '<') {
                const propMatch = text.slice(end).match(/^<(?:HS|SIZE|COLOR)\*[^>\r\n]*>/i);
                if (propMatch) {
                    end += propMatch[0].length;
                    continue;
                }
            }
            if (text[end] === ',' || text[end] === '{' || text[end] === '(' ||
                text[end] === ' ' || text[end] === '\t' || text[end] === '\r' || text[end] === '\n' ||
                (text[end] === '|' && (text[end + 1] === '|' || text[end + 1] === '*')) ||
                (text[end] === '/' && text[end + 1] === '*')) {
                break;
            }
            end++;
        }
        if (end === i) end = i + 1;
        tokens.push({ type: 'note', value: text.slice(i, end) });
        i = end;
    }

    return tokens;
}

/**
 * 尋找指定時間範圍內最佳分拍
 */
function findBestDivForRange(eventsInRange, startTick, endTick, candidateDivisions = STANDARD_DIVISIONS) {
    const duration = endTick - startTick;
    if (duration <= 0) return null;
    let best = null;
    for (const d of candidateDivisions) {
        if (!isExactDivision(d)) continue;
        const step = TICKS / d;
        if (step <= 0 || duration % step !== 0) continue;
        const valid = eventsInRange.every(e => (e.tick - startTick) % step === 0);
        if (valid) {
            const commaCount = duration / step;
            // 優先選用小分拍與常用分拍 (1, 2, 4, 8, 16, 12 等)
            let divWeight = 1.0;
            if (d === 1) divWeight = 0.5;
            else if (d === 2) divWeight = 0.55;
            else if (d === 4) divWeight = 0.6;
            else if (d === 8) divWeight = 0.7;
            else if (d === 16) divWeight = 0.8;
            else if (d === 12) divWeight = 0.85;
            else if (d === 24) divWeight = 1.2;
            else if (d === 32) divWeight = 1.5;
            else if (d === 48) divWeight = 2.0;
            else if (d === 64) divWeight = 3.0;
            else if (d === 96) divWeight = 3.5;
            else if (d === 3 || d === 6) divWeight = 1.0;
            else if (d === 5 || d === 10 || d === 20) divWeight = 1.3;
            else if (d === 7 || d === 14 || d === 28 || d === 56) divWeight = 1.4;
            else if (d === 9 || d === 18 || d === 36) divWeight = 1.5;
            else divWeight = 2.5;

            const score = commaCount * divWeight;
            if (!best || score < best.score) {
                best = { div: d, step, commaCount, score };
            }
        }
    }
    return best;
}

/**
 * 動態規劃尋優：優化連續拍點區段
 * @param {Array<{ tick: number, text: string }>} events 
 * @param {number} totalTicks 
 * @param {number} activeDiv 進入此區段前生效的分拍
 * @param {boolean} forceHeader 是否強制在此區段輸出起始分拍標籤
 * @param {Array<number>} customDivs 該區段內出現過的分拍
 */
function optimizeTimedSection(events, totalTicks, activeDiv = 4, forceHeader = false, customDivs = []) {
    if (totalTicks === 0) {
        const prefix = forceHeader && isExactDivision(activeDiv) ? `{${activeDiv}}` : '';
        return { text: prefix + events.map(e => e.text).join(''), finalDiv: activeDiv };
    }

    const timedEvents = [];
    const trailingEvents = [];
    for (const e of events) {
        if (e.tick < totalTicks) {
            timedEvents.push(e);
        } else {
            trailingEvents.push(e);
        }
    }

    const candidateDivisions = Array.from(new Set([...customDivs, ...STANDARD_DIVISIONS])).filter(isExactDivision);

    const pointsSet = new Set();
    pointsSet.add(0);
    pointsSet.add(totalTicks);
    for (const e of timedEvents) {
        pointsSet.add(e.tick);
    }
    for (let t = 0; t <= totalTicks; t += TICKS) {
        pointsSet.add(t);
    }
    for (let t = 0; t <= totalTicks; t += Math.round(TICKS / 2)) {
        pointsSet.add(t);
    }
    const cutPoints = Array.from(pointsSet).sort((a, b) => a - b);
    const n = cutPoints.length;

    const dp = new Array(n).fill(null);
    dp[0] = { cost: 0, prevIdx: -1, div: activeDiv, segText: '' };

    for (let j = 1; j < n; j++) {
        const endTick = cutPoints[j];
        for (let i = 0; i < j; i++) {
            if (!dp[i]) continue;
            const startTick = cutPoints[i];
            const duration = endTick - startTick;
            if (duration > 16 * TICKS) continue; // 限制單一子段不超過 16 拍

            const eventsInRange = timedEvents.filter(e => e.tick >= startTick && e.tick < endTick);
            const best = findBestDivForRange(eventsInRange, startTick, endTick, candidateDivisions);
            if (!best) continue;

            const isStart = (i === 0);
            const needHeader = isStart ? (forceHeader || activeDiv !== best.div) : (dp[i].div !== best.div);
            let segText = needHeader ? `{${best.div}}` : '';

            const eventMap = new Map();
            for (const e of eventsInRange) {
                const idx = Math.round((e.tick - startTick) / best.step);
                eventMap.set(idx, (eventMap.get(idx) || '') + e.text);
            }
            for (let stepIdx = 0; stepIdx < best.commaCount; stepIdx++) {
                if (eventMap.has(stepIdx)) {
                    segText += eventMap.get(stepIdx);
                }
                segText += ',';
            }

            // 懲罰過於頻繁切換分拍 (15 chars penalty)，鼓勵整段統一
            const switchPenalty = needHeader ? 15 : 0;
            const stepCost = segText.length + switchPenalty;
            const totalCost = dp[i].cost + stepCost;

            if (!dp[j] || totalCost < dp[j].cost) {
                dp[j] = {
                    cost: totalCost,
                    prevIdx: i,
                    div: best.div,
                    segText
                };
            }
        }
    }

    if (!dp[n - 1]) return null;

    let curr = n - 1;
    const segs = [];
    while (curr > 0) {
        segs.unshift(dp[curr].segText);
        curr = dp[curr].prevIdx;
    }
    const trailingText = trailingEvents.map(e => e.text).join('');
    return { text: segs.join('') + trailingText, finalDiv: dp[n - 1].div };
}

/**
 * 驗證格式化後的區段是否與原始音符內容與拍點時間 100% 等價（零遺失守衛）
 */
function verifyFormattedSection(candidateText, entryDiv, expectedEvents, expectedTotalTicks) {
    const outTokens = parseTokens(candidateText);
    let div = entryDiv;
    let tick = 0;
    const outEvents = [];

    for (const tok of outTokens) {
        if (tok.type === 'div') {
            if (!isExactDivision(tok.num)) return null;
            div = tok.num;
        } else if (tok.type === 'note') {
            outEvents.push({ tick, text: tok.value });
        } else if (tok.type === 'comma') {
            if (!isExactDivision(div)) return null;
            tick += TICKS / div;
        }
    }

    if (tick !== expectedTotalTicks) return null;

    const expectedByTick = new Map();
    for (const e of expectedEvents) {
        expectedByTick.set(e.tick, (expectedByTick.get(e.tick) || '') + e.text);
    }
    const outByTick = new Map();
    for (const e of outEvents) {
        outByTick.set(e.tick, (outByTick.get(e.tick) || '') + e.text);
    }
    if (expectedByTick.size !== outByTick.size) return null;
    for (const [t, txt] of expectedByTick) {
        if (outByTick.get(t) !== txt) return null;
    }

    return { finalDiv: div };
}

/**
 * 合併連續碎片行（例如以相同的分拍如 {32} 切碎每音一行的連續快速音符流）
 */
function mergeFragmentLines(text, options = {}) {
    if (!text || typeof text !== 'string') return text;
    const tokens = parseTokens(text);
    if (tokens.length === 0) return text;

    const rawLines = [];
    let curLineTokens = [];
    for (const tok of tokens) {
        if (tok.type === 'whitespace' && tok.value.includes('\n')) {
            rawLines.push({ tokens: curLineTokens, newline: tok.value });
            curLineTokens = [];
        } else {
            curLineTokens.push(tok);
        }
    }
    if (curLineTokens.length > 0) {
        rawLines.push({ tokens: curLineTokens, newline: '' });
    }

    if (rawLines.length <= 1) return text;

    let activeDiv = options.activeDivision || 4;
    const lines = [];

    for (const line of rawLines) {
        let lineStartDiv = activeDiv;
        let hasComment = false;
        let hasBpm = false;
        let hasNonExactDiv = false;
        let lineExplicitDiv = null;
        let lineTicks = 0;
        let noteCount = 0;
        let lastNonWsType = null;

        for (const tok of line.tokens) {
            if (tok.type === 'comment') hasComment = true;
            if (tok.type === 'bpm') hasBpm = true;
            if (tok.type === 'div') {
                if (lineExplicitDiv === null) lineExplicitDiv = tok.num;
                activeDiv = tok.num;
                if (!isExactDivision(tok.num)) hasNonExactDiv = true;
            }
            if (tok.type === 'note') noteCount++;
            if (tok.type === 'comma') {
                if (isExactDivision(activeDiv)) {
                    lineTicks += TICKS / activeDiv;
                } else {
                    hasNonExactDiv = true;
                }
            }
            if (tok.type !== 'whitespace') {
                lastNonWsType = tok.type;
            }
        }

        lines.push({
            tokens: line.tokens,
            newline: line.newline,
            startDiv: lineStartDiv,
            endDiv: activeDiv,
            explicitDiv: lineExplicitDiv,
            hasComment,
            hasBpm,
            hasNonExactDiv,
            endsWithComma: lastNonWsType === 'comma',
            ticks: lineTicks,
            noteCount
        });
    }

    const mergedLines = [];
    let i = 0;
    while (i < lines.length) {
        let cur = lines[i];
        let j = i + 1;

        while (j < lines.length) {
            const next = lines[j];
            // 若兩行之間有空行 (例如 \n\n)、包含註解/BPM/非精準分拍，或前一行未以逗號結尾，不合併
            if (cur.newline.replace(/[^\n]/g, '').length > 1) break;
            if (cur.hasComment || cur.hasBpm || cur.hasNonExactDiv || !cur.endsWithComma) break;
            if (next.hasComment || next.hasBpm || next.hasNonExactDiv) break;

            const sameDiv = (next.explicitDiv !== null && next.explicitDiv === cur.endDiv) ||
                            (next.explicitDiv === null && next.startDiv === cur.endDiv);
            if (!sameDiv) break;

            // 判斷是否為碎片行：
            // 1. 下一行重複宣告相同的分拍 (如 {32}8,\n{32}7,)
            // 2. 或兩行皆為未滿 1/2 小節之極小碎片且分拍 >= 16
            const isExplicitRepeat = (next.explicitDiv !== null && next.explicitDiv === cur.endDiv);
            const isTinyFragment = (next.explicitDiv === null && cur.ticks <= Math.round(TICKS / 2) && next.ticks <= Math.round(TICKS / 2) && cur.endDiv >= 16);

            if (!isExplicitRepeat && !isTinyFragment) break;
            if (cur.ticks + next.ticks > TICKS) break; // 單行不超過 1 小節

            // 合併：若下一行以重複的相同 {div} 開頭，消除該多餘的 div 標籤
            let nextTokens = next.tokens;
            if (nextTokens.length > 0 && nextTokens[0].type === 'div' && nextTokens[0].num === cur.endDiv) {
                nextTokens = nextTokens.slice(1);
            }

            cur.tokens = cur.tokens.concat(nextTokens);
            cur.newline = next.newline;
            cur.ticks += next.ticks;
            cur.noteCount += next.noteCount;
            cur.endDiv = next.endDiv;
            cur.endsWithComma = next.endsWithComma;
            j++;
        }

        mergedLines.push(cur);
        i = j;
    }

    let out = '';
    for (const l of mergedLines) {
        out += l.tokens.map(t => t.value).join('') + l.newline;
    }
    return out;
}

/**
 * 格式化 Simai 譜面文字
 * @param {string} text 欲格式化的譜面片段或全文
 * @param {Object} [options]
 * @param {number} [options.activeDivision=4] 起始生效分拍
 * @returns {string} 格式化後的文本
 */
export function formatSimai(text, options = {}) {
    if (!text || typeof text !== 'string') return text;

    const mergedText = mergeFragmentLines(text, options);
    const tokens = parseTokens(mergedText);
    if (tokens.length === 0) return text;

    let result = '';
    // 分離「輸入端分拍 origDiv」與「輸出端分拍 outDiv」，避免上一區段最佳化切換分拍後污染下一區段的原始時值解讀
    let origDiv = options.activeDivision || 4;
    let outDiv = origDiv;
    let outHasDeclaredDiv = (typeof options.activeDivision === 'number');
    let sectionEntryOrigDiv = origDiv;
    let sectionEntryOutDiv = outDiv;
    let sectionEntryOutHadDeclaredDiv = outHasDeclaredDiv;
    let sectionEvents = [];
    let sectionRawTokens = [];
    let trailingRawTokens = [];
    let sectionCurrentTick = 0;
    let sectionSawExplicitDiv = false;
    let sectionHasNonExactDiv = false;
    let sectionDivisions = new Set();

    function resetSectionState() {
        sectionEntryOrigDiv = origDiv;
        sectionEntryOutDiv = outDiv;
        sectionEntryOutHadDeclaredDiv = outHasDeclaredDiv;
        sectionEvents = [];
        sectionRawTokens = [];
        trailingRawTokens = [];
        sectionCurrentTick = 0;
        sectionSawExplicitDiv = false;
        sectionHasNonExactDiv = false;
        sectionDivisions.clear();
    }

    function emitRawFallback() {
        // 若此區段在出現任何 {div} 前就含有逗號，且輸出端目前分拍與輸入端不一致，需補上原始分拍標籤以保住逗號時值
        let firstTimingTokenType = null;
        let lastRawDiv = null;
        let hasRawDiv = false;
        for (const t of sectionRawTokens) {
            if (firstTimingTokenType === null && (t.type === 'comma' || t.type === 'div')) {
                firstTimingTokenType = t.type;
            }
            if (t.type === 'div') {
                hasRawDiv = true;
                lastRawDiv = t.num;
            }
        }
        if (firstTimingTokenType === 'comma' && outDiv !== sectionEntryOrigDiv && isExactDivision(sectionEntryOrigDiv)) {
            result += `{${sectionEntryOrigDiv}}`;
            outDiv = sectionEntryOrigDiv;
            outHasDeclaredDiv = true;
        }
        for (const t of sectionRawTokens) {
            result += t.value;
        }
        if (hasRawDiv) {
            outDiv = lastRawDiv;
            outHasDeclaredDiv = true;
        }
    }

    function flushCurrentSection() {
        if (sectionRawTokens.length === 0) {
            resetSectionState();
            return;
        }

        // 無逗號區段或含非精準分拍（如 {#0.25}、{13}）直接完整還原原始 Token，絕不遺失任何音符或分拍標籤
        if (sectionCurrentTick === 0 || sectionHasNonExactDiv || !isExactDivision(sectionEntryOrigDiv) || !isExactDivision(sectionEntryOutDiv)) {
            emitRawFallback();
            resetSectionState();
            return;
        }

        const customDivs = Array.from(sectionDivisions);
        if (isExactDivision(sectionEntryOrigDiv) && !customDivs.includes(sectionEntryOrigDiv)) {
            customDivs.push(sectionEntryOrigDiv);
        }
        if (isExactDivision(sectionEntryOutDiv) && !customDivs.includes(sectionEntryOutDiv)) {
            customDivs.push(sectionEntryOutDiv);
        }

        // 僅對逗號之前的拍點進行 DP 最佳分拍，最後一個逗號之後的尾端音符與分拍標籤 (trailingRawTokens) 原樣銜接
        const timedEvents = sectionEvents.filter(e => e.tick < sectionCurrentTick);
        const forceHeader = !sectionEntryOutHadDeclaredDiv && sectionSawExplicitDiv;
        const opt = optimizeTimedSection(timedEvents, sectionCurrentTick, sectionEntryOutDiv, forceHeader, customDivs);

        let accepted = null;
        if (opt) {
            let suffix = '';
            let suffixDiv = opt.finalDiv;
            for (const tok of trailingRawTokens) {
                if (tok.type === 'div') {
                    if (tok.num === suffixDiv) continue;
                    suffixDiv = tok.num;
                    suffix += tok.value;
                } else {
                    suffix += tok.value;
                }
            }
            const candidateText = opt.text + suffix;
            const verified = verifyFormattedSection(candidateText, sectionEntryOutDiv, sectionEvents, sectionCurrentTick);
            if (verified) {
                accepted = { text: candidateText, finalDiv: verified.finalDiv };
            }
        }

        if (accepted) {
            result += accepted.text;
            outDiv = accepted.finalDiv;
            if (sectionSawExplicitDiv || accepted.finalDiv !== sectionEntryOutDiv) {
                outHasDeclaredDiv = true;
            }
        } else {
            // 安全回退：如果無法優化或等價驗證未通過，100% 完整還原原始 Token，絕不遺失音符、分拍或逗號
            emitRawFallback();
        }
        resetSectionState();
    }

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];

        if (tok.type === 'bpm') {
            flushCurrentSection();
            result += tok.value;
            continue;
        }

        if (tok.type === 'comment') {
            flushCurrentSection();
            result += tok.value;
            continue;
        }

        if (tok.type === 'whitespace') {
            if (tok.value.includes('\n')) {
                flushCurrentSection();
                result += tok.value;
            } else {
                sectionRawTokens.push(tok);
                trailingRawTokens.push(tok);
            }
            continue;
        }

        if (tok.type === 'div') {
            sectionSawExplicitDiv = true;
            origDiv = tok.num;
            if (isExactDivision(tok.num)) {
                sectionDivisions.add(tok.num);
            } else {
                sectionHasNonExactDiv = true;
            }
            sectionRawTokens.push(tok);
            trailingRawTokens.push(tok);
            continue;
        }

        if (tok.type === 'note') {
            // 檢查是否為譜面結尾標籤 E (後面若無後續實質音符或逗號即為結束符號)
            if (tok.value === 'E') {
                const hasMoreNotes = tokens.slice(i + 1).some(t => t.type === 'note' || t.type === 'comma');
                if (!hasMoreNotes) {
                    flushCurrentSection();
                    result += 'E';
                    continue;
                }
            }
            sectionEvents.push({ tick: sectionCurrentTick, text: tok.value });
            sectionRawTokens.push(tok);
            trailingRawTokens.push(tok);
            continue;
        }

        if (tok.type === 'comma') {
            if (isExactDivision(origDiv)) {
                sectionCurrentTick += TICKS / origDiv;
            } else {
                sectionHasNonExactDiv = true;
            }
            sectionRawTokens.push(tok);
            trailingRawTokens = [];
            continue;
        }
    }

    flushCurrentSection();
    return result;
}



/**
 * 格式化整篇文件 (支援完整 maidata.txt 含 &inote_ 標籤)
 * @param {string} fullText 
 * @param {Object} [options]
 * @returns {string}
 */
export function formatDocument(fullText, options = {}) {
    if (!fullText || typeof fullText !== 'string') return fullText;

    // 若為完整 maidata.txt (含 &inote_\d+= 標籤)，個別格式化各難度之譜面內容
    const inoteRegex = /(&inote_\d+\s*=)([\s\S]*?)(?=(?:&inote_\d+\s*=|\n&[a-zA-Z0-9_]+\s*=|(?:\r?\n)?E(?:\r?\n)?$|$))/gi;
    if (/&inote_\d+\s*=/i.test(fullText)) {
        return fullText.replace(inoteRegex, (match, prefix, content) => {
            const trimmed = content.trim();
            if (!trimmed) return match;
            return prefix + '\n' + formatSimai(trimmed, options) + '\n';
        });
    }

    return formatSimai(fullText, options);
}

/**
 * 處理編輯器輸入框中的格式化請求 (Format Document / Format Selection)
 * @param {HTMLTextAreaElement} editorInput 
 * @param {Object} [options]
 * @param {Function} [options.simpleToast]
 * @param {Function} [options.t]
 * @returns {boolean} 是否進行了變更
 */
export function handleFormatDocument(editorInput, options = {}) {
    if (!editorInput) return false;

    const { simpleToast = () => {}, t = (k) => k } = options;
    const fullText = editorInput.value || '';
    const selStart = editorInput.selectionStart;
    const selEnd = editorInput.selectionEnd;
    const hasSelection = (selStart !== selEnd && selEnd > selStart);

    let newFullText = '';
    let newSelStart = selStart;
    let newSelEnd = selEnd;

    if (hasSelection) {
        // 格式化選取範圍 (Format Selection)
        const selectedText = fullText.slice(selStart, selEnd);
        const activeDiv = detectDivisionBefore(fullText, selStart);
        const formattedSelection = formatSimai(selectedText, { activeDivision: activeDiv });

        if (formattedSelection === selectedText) {
            simpleToast({
                content: t('menu.formatDocumentNoChange') || '選取範圍已是最佳切分格式',
                type: 'info',
                timeout: 1500
            });
            return false;
        }

        newFullText = fullText.slice(0, selStart) + formattedSelection + fullText.slice(selEnd);
        newSelStart = selStart;
        newSelEnd = selStart + formattedSelection.length;
    } else {
        // 格式化整篇文件 (Format Document)
        newFullText = formatDocument(fullText);

        if (newFullText === fullText) {
            simpleToast({
                content: t('menu.formatDocumentNoChange') || '文件格式已是最佳狀態',
                type: 'info',
                timeout: 1500
            });
            return false;
        }
        newSelStart = selStart;
        newSelEnd = selEnd;
    }

    editorInput.value = newFullText;
    editorInput.setSelectionRange(newSelStart, newSelEnd);

    // 觸發 input 事件以同步高亮、觸發歷史堆疊 (Undo/Redo) 與即時解析
    editorInput.dispatchEvent(new Event('input', { bubbles: true }));

    simpleToast({
        content: hasSelection
            ? (t('menu.formatSelectionDone') || '已完成選取範圍格式化')
            : (t('menu.formatDocumentDone') || '已完成文件格式化 (Format Document)'),
        type: 'success',
        timeout: 1800
    });

    return true;
}
