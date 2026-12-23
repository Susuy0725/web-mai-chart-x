import { normalizeRenderResolution } from '../core/settingNormalizers.js';

/**
 * 獨立圓盤渲染器之預設設定值與正規化工具（零 DOM / App 狀態依賴）。
 */
export const DEFAULT_RENDER_SETTINGS = Object.freeze({
    speed: 6.5,
    touchSpeed: 7,
    slideSpeed: 0,
    middleDisplay: 1,
    skin: 'Default',
    showSensor: false,
    showSensorTextWhenPaused: false,
    rotateStars: true,
    pinkStars: false,
    showJudge: true,
    showCriticalPerfect: true,
    showBreakCriticalPerfect: true,
    showFastLate: true,
    sensorHighlight: true,
    middleDistance: 0.25,
    effectDecayTime: 0.4,
    hanabiEffectDecayTime: 0.8,
    noteBaseSize: 11,
    limitSlideCount: false,
    maxSlideCount: 500,
    renderSurroundingAuxiliaryText: true,
    slideArrowHideBySensor: true,
    majdataMineSlide: false,
    showOutline: true,
    showTapHold: true,
    showTouch: true,
    showSlideTrack: true,
    showNoteArc: true,
    showBorder: true,
    showUI: false,
    showUIPosition: 'top-left',
    canvasAspectRatio: 'auto',
    renderResolution: 'auto',
    lowRes: false,
    richHitEffect: 'standard',
    drawHanabiEffect: true,
    richHanabi: true,
    drawHitEffect: true,
    showEachLine: true,
    showOffsetHeatmap: true,
    simplayVirtualFinger: true,
    simplayShowVirtualFinger: true,
});

/**
 * 圓盤渲染設定鍵的特殊副作用宣告（未列於此表但屬於 DEFAULT_RENDER_SETTINGS 者預設僅需重繪）。
 */
export const RENDER_SETTING_EFFECTS = Object.freeze({
    speed: Object.freeze({ metrics: true }),
    touchSpeed: Object.freeze({ metrics: true }),
    noteBaseSize: Object.freeze({ invalidateCaches: true }),
    renderResolution: Object.freeze({ resize: true, invalidateCaches: true, smoothingQuality: true }),
    lowRes: Object.freeze({ resize: true, invalidateCaches: true, smoothingQuality: true }),
    canvasAspectRatio: Object.freeze({ resize: true, invalidateCaches: true }),
    skin: Object.freeze({ skin: true, redraw: false }),
});

/**
 * 依據 patch 內容分類渲染器與宿主所需執行的同步動作。
 * @param {Object|null} [patch={}]
 * @returns {{
 *   changedKeys: string[],
 *   renderKeys: string[],
 *   hasRenderChange: boolean,
 *   needsMetrics: boolean,
 *   needsInvalidateCaches: boolean,
 *   needsSmoothingQuality: boolean,
 *   needsResize: boolean,
 *   needsSkinReload: boolean,
 *   needsRedraw: boolean,
 * }}
 */
export function classifyRenderSettingsPatch(patch = {}) {
    const result = {
        changedKeys: [],
        renderKeys: [],
        hasRenderChange: false,
        needsMetrics: false,
        needsInvalidateCaches: false,
        needsSmoothingQuality: false,
        needsResize: false,
        needsSkinReload: false,
        needsRedraw: false,
    };

    if (!patch || typeof patch !== 'object') {
        return result;
    }

    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        result.changedKeys.push(key);

        if (!Object.prototype.hasOwnProperty.call(DEFAULT_RENDER_SETTINGS, key)) {
            continue;
        }

        result.hasRenderChange = true;
        result.renderKeys.push(key);

        const effect = RENDER_SETTING_EFFECTS[key];
        if (effect) {
            if (effect.metrics) result.needsMetrics = true;
            if (effect.invalidateCaches) result.needsInvalidateCaches = true;
            if (effect.smoothingQuality) result.needsSmoothingQuality = true;
            if (effect.resize) result.needsResize = true;
            if (effect.skin) result.needsSkinReload = true;
            if (effect.redraw !== false) result.needsRedraw = true;
        } else {
            result.needsRedraw = true;
        }
    }

    return result;
}

/**
 * 將外部傳入之局部設定物件與 DEFAULT_RENDER_SETTINGS 合併為完整設定。
 * @param {Object|null} [partial={}]
 * @returns {Object}
 */
export function normalizeRenderSettings(partial = {}) {
    const source = (partial && typeof partial === 'object') ? partial : {};
    const merged = {
        ...DEFAULT_RENDER_SETTINGS,
        ...source,
    };
    const hasRenderRes = Object.prototype.hasOwnProperty.call(source, 'renderResolution') && source.renderResolution !== undefined;
    const hasLowRes = Object.prototype.hasOwnProperty.call(source, 'lowRes') && source.lowRes !== undefined;
    if (hasRenderRes) {
        merged.renderResolution = normalizeRenderResolution(source.renderResolution, merged.lowRes);
        merged.lowRes = merged.renderResolution === '1';
    } else if (hasLowRes) {
        merged.lowRes = Boolean(source.lowRes);
        merged.renderResolution = merged.lowRes ? '1' : 'auto';
    }
    return merged;
}
