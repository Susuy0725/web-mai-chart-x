/**
 * @file simaiTextScan.js
 * @description Simai 文字的純函式掃描工具（無 DOM 相依），供編輯器與引擎共用。
 */

/**
 * 掃描 Simai 文字中的頂層逗號（略過 || 與 |* *| 註解、<KEY*...> 屬性標籤及括號內逗號）
 * @param {number} limit 掃描上限（字元索引）
 * @param {number} [maxCount] 累計到此數量即停止
 * @returns {{count:number, endIndex:number}} 已計數的頂層逗號數與停止位置
 */
export function scanTopLevelCommas(text, limit, maxCount = Infinity) {
    let count = 0;
    let i = 0;
    let inBracket = 0;
    let inParen = 0;
    let inBrace = 0;

    while (i < limit && count < maxCount) {
        const c = text[i];
        const next = text[i + 1];

        // 1. 單行註解 ||
        if (c === '|' && next === '|') {
            i += 2;
            while (i < limit && text[i] !== '\n' && text[i] !== '\r') i++;
            if (i < limit && text[i] === '\r') {
                i++;
                if (i < limit && text[i] === '\n') i++;
            } else if (i < limit && text[i] === '\n') {
                i++;
            }
            continue;
        }

        // 2. 多行註解 |* ... *|
        if (c === '|' && next === '*') {
            i += 2;
            while (i < limit) {
                if (text[i] === '*' && text[i + 1] === '|') {
                    i += 2;
                    break;
                }
                i++;
            }
            continue;
        }

        // 3. 屬性標籤 <[A-Za-z]+\*[^>]*> (例如 <SIZE*(1.5,2)>)
        if (c === '<') {
            const propMatch = text.slice(i).match(/^<[A-Za-z]+\*[^>]*>/);
            if (propMatch) {
                i += propMatch[0].length;
                continue;
            }
        }

        // 4. 括號追蹤
        if (c === '[') inBracket++;
        else if (c === ']') inBracket = Math.max(0, inBracket - 1);
        else if (c === '(') inParen++;
        else if (c === ')') inParen = Math.max(0, inParen - 1);
        else if (c === '{') inBrace++;
        else if (c === '}') inBrace = Math.max(0, inBrace - 1);

        // 5. 頂層逗號分隔符
        if (c === ',' && inBracket === 0 && inParen === 0 && inBrace === 0) {
            count++;
        }

        i++;
    }

    return { count, endIndex: i };
}

/**
 * 取得第 commaIndex 個頂層逗號之後的字元索引（即第 commaIndex 個音符區段的起點）
 * @param {string} text
 * @param {number} commaIndex
 * @returns {number}
 */
export function findCommaCharIndex(text, commaIndex) {
    if (!text || commaIndex <= 0) return 0;
    return scanTopLevelCommas(text, text.length, commaIndex).endIndex;
}
