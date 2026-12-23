/**
 * @file playbackController.js
 * @description 編輯器層的播放控制器：管理起播條件與等待狀態。
 * PlaybackEngine.play() 一律立即播放；使用者操作（按鈕、快捷鍵、外部視窗）經由本控制器，
 * 待所有條件通過後才呼叫引擎。直接呼叫引擎（例如執行遠端播放指令）則不受條件限制。
 */

import { eventBus, EVENTS } from '../core/eventBus.js';

const DEFAULT_CONDITION_TIMEOUT_MS = 30000;

/**
 * @typedef {Object} StartContext
 * @property {number} realTime - 提出播放時的時間軸位置（秒）
 * @property {number} globalTime - 提出播放時的譜面時間（秒）
 * @property {AbortSignal} signal - 等待被取消或逾時時觸發
 */

export class PlaybackController {
    /**
     * @param {Object} options
     * @param {import('../core/playbackEngine.js').PlaybackEngine} options.engine
     * @param {() => void} [options.onWaitStart] - 開始等待時同步呼叫，仍在使用者手勢內，可用來喚醒音訊
     * @param {(error: Error) => void} [options.onStartFailed] - 條件拋出錯誤或逾時
     */
    constructor({ engine, onWaitStart, onStartFailed }) {
        this.engine = engine;
        this._onWaitStart = onWaitStart;
        this._onStartFailed = onStartFailed;
        /** @type {Map<string, {id: string, check: Function, timeoutMs: number}>} */
        this._conditions = new Map();
        /** @type {{abort: AbortController, condition: Object|null}|null} */
        this._pending = null;

        // 等待期間若引擎已被直接播放、停止、重設或跳轉，原本的起播請求即失效
        const cancel = () => this.cancelPendingStart();
        eventBus.on(EVENTS.PLAYBACK_STATE_CHANGED, cancel);
        eventBus.on(EVENTS.PLAYBACK_SEEK, cancel);
    }

    get isPending() {
        return this._pending !== null;
    }

    /**
     * 新增起播條件，依註冊順序逐一檢查。回傳 false 代表取消本次播放，其他值代表通過；
     * 回傳 Promise 時會等待其完成。全部條件皆為同步時，播放也會同步開始。
     * @param {string} id
     * @param {(context: StartContext) => (boolean|void|Promise<boolean|void>)} check
     * @param {{timeoutMs?: number}} [options]
     * @returns {() => void} 移除此條件；若正在等待它，會一併取消該次播放
     */
    addStartCondition(id, check, { timeoutMs = DEFAULT_CONDITION_TIMEOUT_MS } = {}) {
        if (typeof id !== 'string' || !id) throw new TypeError('[PlaybackController] 條件 ID 必須為非空字串');
        if (typeof check !== 'function') throw new TypeError('[PlaybackController] 條件必須為函式');
        if (this._conditions.has(id)) throw new Error(`[PlaybackController] 起播條件已存在: ${id}`);

        const condition = { id, check, timeoutMs };
        this._conditions.set(id, condition);
        return () => {
            if (this._conditions.get(id) !== condition) return;
            this._conditions.delete(id);
            if (this._pending?.condition === condition) this.cancelPendingStart();
        };
    }

    requestPlay() {
        if (this.engine.isPlaying || this._pending) return;

        const abort = new AbortController();
        const context = Object.freeze({
            realTime: this.engine.realTime,
            globalTime: this.engine.globalTime,
            signal: abort.signal
        });
        const queue = [...this._conditions.values()];

        while (queue.length > 0) {
            const condition = queue.shift();
            let result;
            try {
                result = condition.check(context);
            } catch (error) {
                this._reportFailure(error);
                return;
            }
            if (typeof result?.then === 'function') {
                this._waitForConditions(condition, result, queue, context, abort);
                return;
            }
            if (result === false) return;
        }
        this.engine.play();
    }

    /** 播放中則暫停，等待中則取消，否則提出播放 */
    toggle() {
        if (this.engine.isPlaying || this._pending) {
            this.pause();
        } else {
            this.requestPlay();
        }
    }

    pause() {
        this.cancelPendingStart();
        this.engine.pause();
    }

    cancelPendingStart() {
        const pending = this._pending;
        if (!pending) return;
        this._setPending(null);
        pending.abort.abort();
    }

    async _waitForConditions(condition, firstResult, queue, context, abort) {
        const pending = { abort, condition };
        this._setPending(pending);

        try {
            this._onWaitStart?.();
            let result = await this._withTimeout(firstResult, condition, abort.signal);
            while (result !== false && queue.length > 0) {
                const next = queue.shift();
                if (this._conditions.get(next.id) !== next) continue; // 等待期間已移除
                pending.condition = next;
                result = await this._withTimeout(next.check(context), next, abort.signal);
            }
            if (this._pending !== pending) return;
            this._setPending(null);
            if (result !== false) this.engine.play();
        } catch (error) {
            if (this._pending !== pending) return; // 已取消，不視為失敗
            this.cancelPendingStart();
            this._reportFailure(error);
        }
    }

    _withTimeout(result, condition, signal) {
        return new Promise((resolve, reject) => {
            const onAbort = () => finish(reject, new Error('起播已取消'));
            const timer = setTimeout(
                () => finish(reject, new Error(`起播條件逾時: ${condition.id}`)),
                condition.timeoutMs
            );
            const finish = (settle, value) => {
                clearTimeout(timer);
                signal.removeEventListener('abort', onAbort);
                settle(value);
            };
            if (signal.aborted) {
                onAbort();
                return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
            Promise.resolve(result).then((v) => finish(resolve, v), (e) => finish(reject, e));
        });
    }

    _setPending(pending) {
        this._pending = pending;
        eventBus.emit(EVENTS.PLAYBACK_PENDING_CHANGED, { isPending: pending !== null });
    }

    _reportFailure(error) {
        console.error('[PlaybackController] 無法開始播放:', error);
        this._onStartFailed?.(error);
    }
}
