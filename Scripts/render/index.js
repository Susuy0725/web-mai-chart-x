/**
 * Web mai Chart X — 獨立純 ESM 圓盤渲染套件入口
 * 零編輯器 / IndexedDB / AudioContext / 全域 window 單例依賴，可於瀏覽器、CDN ESM、Web Worker 或自訂 Canvas 環境直接匯入。
 */
export {
    SimaiRenderer,
    isFlippedSlideJustKey,
    clearGlobalSpriteCaches,
} from './simaiRenderer.js';

export {
    SimaiRenderer as PlaySimaiRenderer,
} from './playRenderer.js';

export {
    createChartPlayer,
} from './chartPlayer.js';

export { RenderOverlayRegistry } from './overlayRegistry.js';
export { createJudgeEffectSink } from './judgeEffectSink.js';

export {
    loadSkinImages,
    loadRendererFonts,
    CORE_IMAGE_KEYS,
    SECONDARY_IMAGE_KEYS,
    WIFI_PREFIXES,
    DEFAULT_SKIN_BASE_URL,
    DEFAULT_FONT_BASE_URL,
} from './skinLoader.js';

export {
    DEFAULT_RENDER_SETTINGS,
    RENDER_SETTING_EFFECTS,
    normalizeRenderSettings,
    classifyRenderSettingsPatch,
} from './defaultRenderSettings.js';

export {
    getTouchPaths,
    touchPaths,
    parseMaidata,
    imgNotExists,
    createWorkCanvas,
    parseNoteColor,
    getColoredImage,
    clearColorCache,
    getTintedImage,
    clearTintCache,
    getBrightenedImage,
    clearBrightnessCache,
    getTintedAndBrightenedImage,
    clearFusedBreakCache,
    clearPrimitiveCanvasCaches,
} from './renderPrimitives.js';

export { simaiDecode } from '../decode.js';
export { SimaiLogicControler } from '../core/simaiLogicControler.js';
export { buildPlayScoreRes } from '../core/noteScore.js';
export {
    scaleBase,
    innerCirleBase,
    noteRefPos,
    touchRefPos,
    PathRecorder,
} from '../core/chartGeometry.js';
