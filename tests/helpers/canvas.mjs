// 記錄繪圖呼叫的假畫布，用來比對重構前後的繪製內容。
import { createHash } from 'node:crypto';

const round = (v) => (Math.abs(v) < 1e-9 ? 0 : Math.round(v * 100) / 100);

export function createRecorder() {
    const calls = [];
    const images = new Set();
    const state = {};
    const describe = (v) => {
        if (typeof v === 'number') return round(v);
        if (typeof v === 'string' || typeof v === 'boolean' || v == null) return v;
        if (v.name) { images.add(v.name); return v.name; }
        if (Array.isArray(v)) return v.map(describe);
        return '*';
    };
    const fakeImage = (name) => ({ name, width: 122, height: 200, naturalWidth: 122, naturalHeight: 200, complete: true });
    const ctx = new Proxy(state, {
        get(target, key) {
            if (key in target) return target[key];
            if (key === 'canvas') return canvas;
            if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
            if (key === 'measureText') return () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 2 });
            if (key === 'getImageData') return (x, y, w = 1, h = 1) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h });
            return (...args) => {
                calls.push([key, ...args.map(describe)]);
                return { addColorStop() {} };
            };
        },
        set(target, key, value) {
            target[key] = value;
            calls.push(['=', key, describe(value)]);
            return true;
        },
    });
    const canvas = { width: 800, height: 800, clientWidth: 800, clientHeight: 800, style: {}, getContext: () => ctx, addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 800 }) };
    return {
        ctx,
        canvas,
        images: new Proxy({}, { get: (_, key) => (typeof key === 'string' ? fakeImage(key) : undefined) }),
        /** 取出目前紀錄並清空：用到的貼圖名稱與完整呼叫序列的雜湊 */
        take() {
            const result = { images: [...images].sort(), calls: calls.length, hash: createHash('sha1').update(JSON.stringify(calls)).digest('hex').slice(0, 12) };
            calls.length = 0;
            images.clear();
            return result;
        },
    };
}
