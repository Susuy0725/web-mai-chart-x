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
    maxSlideCount: 500,
    renderSurroundingAuxiliaryText: true,
    slideIllegalRed: false,
    slideArrowHideBySensor: true,
    showOutline: true,
    showTapHold: true,
    showTouch: true,
    showSlideTrack: true,
    showNoteArc: true,
    showBorder: true,
    showUI: false,
    showUIPosition: 'top-left',
    canvasAspectRatio: 'auto',
    lowRes: false,
    richHitEffect: 'standard',
    drawHanabiEffect: true,
    richHanabi: true,
});

/**
 * 將外部傳入之局部設定物件與 DEFAULT_RENDER_SETTINGS 合併為完整設定。
 * @param {Object|null} [partial={}]
 * @returns {Object}
 */
export function normalizeRenderSettings(partial = {}) {
    return {
        ...DEFAULT_RENDER_SETTINGS,
        ...(partial && typeof partial === 'object' ? partial : {}),
    };
}
