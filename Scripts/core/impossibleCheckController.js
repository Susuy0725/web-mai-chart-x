/**
 * impossibleCheckController.js
 * 編輯器用無理檢測排程：去抖、過期取消與結果回呼。
 *
 * 檢測在背景 Worker 執行。傳送的是譜面文字而非音符陣列：音符帶有大量路徑資料，
 * 光是複製就會占住主執行緒數十毫秒。Worker 無法使用時才退回主執行緒分片執行。
 */

import { analyzeChartImpossibleAsync } from './impossibleDetector.js';

const DEFAULT_DELAY_MS = 120;

/** 判定引擎只讀取純值設定；略過物件與函式，確保可傳送至 Worker */
function pickPlainSettings(settings) {
    const plain = {};
    for (const key in settings) {
        const value = settings[key];
        if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
            plain[key] = value;
        }
    }
    return plain;
}

export class ImpossibleCheckController {
    /**
     * @param {(busy: boolean) => void} [onBusyChange] 排程中／執行中狀態改變時的回呼（供介面顯示解析中）
     */
    constructor(onBusyChange = null) {
        this._runId = 0;
        this._debounceTimer = null;
        this._busy = false;
        this._onBusyChange = typeof onBusyChange === 'function' ? onBusyChange : null;
        this._worker = null;
        this._workerUnavailable = typeof Worker === 'undefined';
        /** @type {{ id: number, job: Object } | null} 已交給 Worker、尚未回報的檢測 */
        this._workerRun = null;
    }

    _setBusy(busy) {
        if (this._busy === busy) return;
        this._busy = busy;
        this._onBusyChange?.(busy);
    }

    cancel() {
        this._runId++;
        if (this._debounceTimer !== null) {
            clearTimeout(this._debounceTimer);
            this._debounceTimer = null;
        }
        if (this._workerRun) {
            this._workerRun = null;
            this._worker?.postMessage({ id: this._runId, type: 'CANCEL' });
        }
        this._setBusy(false);
    }

    /**
     * 排程於譜面解析完成後執行無理檢測，會取代尚未完成的前一次檢測。
     * @param {Object} job
     * @param {Array<Object>} job.notes 目前的音符，僅供 Worker 無法使用時在主執行緒檢測
     * @param {string} job.chartText 解碼出 notes 的譜面文字
     * @param {boolean|number} job.baseOffset 解碼時使用的 baseOffset
     * @param {Object} job.decodeOptions 解碼時使用的選項
     * @param {Object} job.settings
     * @param {boolean} job.unlockHoldLock
     * @param {number} [job.delayMs]
     * @param {(res: { items: Array<Object>, positions: Array<number> }) => void} onComplete
     */
    schedule(job, onComplete) {
        this.cancel();
        const id = this._runId;
        this._setBusy(true);
        this._debounceTimer = setTimeout(() => {
            this._debounceTimer = null;
            this._start(id, { ...job, onComplete });
        }, job.delayMs ?? DEFAULT_DELAY_MS);
    }

    _start(id, job) {
        const worker = this._getWorker();
        if (!worker) {
            this._runOnMainThread(id, job);
            return;
        }
        this._workerRun = { id, job };
        worker.postMessage({
            id,
            type: 'CHECK',
            chartText: job.chartText,
            baseOffset: job.baseOffset,
            decodeOptions: job.decodeOptions,
            options: { settings: pickPlainSettings(job.settings), unlockHoldLock: job.unlockHoldLock },
        });
    }

    _getWorker() {
        if (this._worker || this._workerUnavailable) return this._worker;
        try {
            this._worker = new Worker(new URL('../workers/impossibleWorker.js', import.meta.url), { type: 'module' });
        } catch (err) {
            this._disableWorker(err);
            return null;
        }
        this._worker.onmessage = (e) => {
            const { id, success, result, error } = e.data;
            if (id !== this._workerRun?.id) return;
            const { job } = this._workerRun;
            this._workerRun = null;
            if (success) this._finish(id, job, result);
            else this._fail(id, error);
        };
        this._worker.onerror = (err) => this._disableWorker(err.message || err);
        return this._worker;
    }

    /** Worker 載入失敗或崩潰：本次工作階段改用主執行緒，並接手尚未回報的檢測 */
    _disableWorker(reason) {
        console.warn('[ImpossibleCheck] 背景檢測無法使用，改在主執行緒分片執行:', reason);
        this._worker?.terminate();
        this._worker = null;
        this._workerUnavailable = true;
        const run = this._workerRun;
        this._workerRun = null;
        if (run) this._runOnMainThread(run.id, run.job);
    }

    _runOnMainThread(id, job) {
        analyzeChartImpossibleAsync(job.notes, {
            settings: job.settings,
            unlockHoldLock: job.unlockHoldLock,
            isCancelled: () => id !== this._runId,
        }).then(
            (res) => { if (!res.cancelled) this._finish(id, job, res); },
            (err) => this._fail(id, err)
        );
    }

    _finish(id, job, res) {
        if (id !== this._runId) return;
        this._setBusy(false);
        job.onComplete(res);
    }

    _fail(id, err) {
        if (id !== this._runId) return;
        this._setBusy(false);
        console.warn('[ImpossibleCheck] 檢測過程發生例外:', err);
    }
}
