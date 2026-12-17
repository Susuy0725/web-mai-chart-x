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
