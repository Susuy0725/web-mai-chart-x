/**
 * @file durationSyntax.js
 * @description Simai 時長語法（Hold / Slide 的 [t:b]、[bpm#t:b]、[#秒] 等）共用解析工具。
 */

/**
 * 將「t:b」拍數字串寫入狀態物件的 time / beat（無效值回退為 4 與 1）
 * @param {{ time: number, beat: number }} state
 * @param {string} pair
 */
export function applyBeatPair(state, pair) {
    const [tStr, btStr] = String(pair ?? '').split(':');
    state.time = parseInt(tStr, 10) || 4;
    state.beat = parseInt(btStr, 10) || 1;
}

/**
 * 解析 Hold 時長內文（不含括號）並寫入狀態：#秒、秒、t:b、bpm#t:b
 * @param {object} state 需具備 mode / holdUseHash / holdSeconds / holdBpm / time / beat 欄位
 * @param {string} clean
 */
export function parseHoldDurationInto(state, clean) {
    if (clean.startsWith('#')) {
        state.mode = 'seconds';
        state.holdUseHash = true;
        state.holdSeconds = parseFloat(clean.substring(1)) || 1.0;
    } else if (clean.includes('#') && clean.includes(':')) {
        state.mode = 'beat';
        const [bStr, tbStr] = clean.split('#');
        state.holdBpm = bStr;
        applyBeatPair(state, tbStr);
    } else if (clean.includes(':')) {
        state.mode = 'beat';
        applyBeatPair(state, clean);
    } else if (!isNaN(parseFloat(clean))) {
        state.mode = 'seconds';
        state.holdUseHash = false;
        state.holdSeconds = parseFloat(clean) || 1.0;
    }
}
