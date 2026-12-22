/**
 * impossibleWorker.js
 * 無理檢測 Web Worker：自行解碼譜面文字並執行整段模擬，主執行緒只需傳入文字與接收診斷清單
 */

import { simaiDecode } from '../decode.js';
import { analyzeChartImpossibleAsync } from '../core/impossibleDetector.js';

// 每個分片之間讓出一次事件迴圈，才收得到新的檢測或取消訊息
const SLICE_BUDGET_MS = 40;

let latestId = 0;

self.onmessage = async (e) => {
    const { id, type, chartText, baseOffset, decodeOptions, options } = e.data || {};
    latestId = id;
    if (type !== 'CHECK') return;

    const isCancelled = () => id !== latestId;
    try {
        const { notes } = simaiDecode(chartText, baseOffset, decodeOptions);
        const result = await analyzeChartImpossibleAsync(notes, {
            ...options,
            budgetMs: SLICE_BUDGET_MS,
            scheduleSlice: (fn) => setTimeout(fn, 0),
            isCancelled,
        });
        if (!isCancelled()) self.postMessage({ id, success: true, result });
    } catch (err) {
        self.postMessage({ id, success: false, error: err?.message || String(err) });
    }
};
