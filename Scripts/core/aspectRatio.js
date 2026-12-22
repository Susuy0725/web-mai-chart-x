/**
 * @file aspectRatio.js
 * @description 畫面比例設定值解析（純計算，供版面與渲染器共用）。
 */

export const CANVAS_ASPECT_RATIOS = Object.freeze({
    auto: null,
    '16:9': 16 / 9,
    '4:3': 4 / 3,
    '1:1': 1,
    '3:4': 3 / 4,
    '9:16': 9 / 16,
});

/**
 * 解析畫面比例設定值為數值長寬比 (w / h)；回傳 null 表示不限制比例（自動填滿）。
 * @param {string} aspectRatio
 * @returns {number|null}
 */
export function parseCanvasAspectRatio(aspectRatio) {
    if (!aspectRatio || aspectRatio === 'auto') return null;
    if (Object.prototype.hasOwnProperty.call(CANVAS_ASPECT_RATIOS, aspectRatio)) {
        return CANVAS_ASPECT_RATIOS[aspectRatio];
    }
    if (typeof aspectRatio === 'string') {
        const match = aspectRatio.trim().match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/);
        if (match) {
            const w = Number(match[1]);
            const h = Number(match[2]);
            if (w > 0 && h > 0) return w / h;
        }
    }
    return null;
}
