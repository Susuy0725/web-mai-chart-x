// 讓瀏覽器模組能在 Node 載入的最小替身環境。僅供行為快照測試使用。
const stub = () => new Proxy(function () {}, {
    get: (_, key) => {
        if (key === Symbol.toPrimitive) return () => '';
        if (key === Symbol.iterator) return function* () {};
        if (key === 'then') return undefined;
        return stub();
    },
    apply: () => stub(),
    construct: () => stub(),
});

for (const key of ['window', 'document', 'localStorage', 'indexedDB']) {
    globalThis[key] ??= stub();
}
globalThis.fetch = () => Promise.reject(new Error('測試環境不發送網路請求'));

// 模組載入時的初始化訊息與測試結果無關
for (const method of ['log', 'info', 'warn', 'error', 'debug', 'group', 'groupEnd']) {
    console[method] = () => {};
}

const root = new URL('../../Scripts/', import.meta.url);

/** 以 Scripts/ 為基準動態匯入模組，確保替身環境已先就緒 */
export const load = (path) => import(new URL(path, root).href);
