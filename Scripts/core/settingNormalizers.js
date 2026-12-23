/**
 * settingNormalizers.js
 *
 * 零相依的設定值正規化輔助函式，避免底層渲染與模擬模組反向匯入 settingsConfig.js 造成循環相依。
 */

export function normalizeTimeDisplayCapsuleMode(value) {
    if (value === 'both' || value === 'time' || value === 'speed' || value === 'off') {
        return value;
    }
    if (value === false) return 'off';
    return 'both';
}

export function isSimplayVirtualFingerEnabled(value) {
    if (value === 'sensor' || value === false) return false;
    return true;
}

const VALID_RENDER_RESOLUTIONS = new Set(['auto', '1', '1.5', '2', '3']);

export function normalizeRenderResolution(value, legacyLowRes = false) {
    if (value !== undefined && value !== null) {
        const str = String(value);
        if (VALID_RENDER_RESOLUTIONS.has(str)) {
            return str;
        }
    }
    if (legacyLowRes === true) {
        return '1';
    }
    return 'auto';
}

export function resolveRenderDPR(settings, win = globalThis) {
    const mode = normalizeRenderResolution(settings?.renderResolution, settings?.lowRes);
    if (mode === 'auto') {
        const raw = (win && Number.isFinite(win.devicePixelRatio) && win.devicePixelRatio > 0)
            ? win.devicePixelRatio
            : 1;
        return Math.min(raw, 3);
    }
    return Number(mode);
}

export function isLowResolutionMode(settings) {
    return normalizeRenderResolution(settings?.renderResolution, settings?.lowRes) === '1';
}
